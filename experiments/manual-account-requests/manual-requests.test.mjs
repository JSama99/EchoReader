import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handleManualRequest} from './manual-service.mjs';

const first='00000000-0000-4000-8000-000000000001';
const second='00000000-0000-4000-8000-000000000002';
const digest='a'.repeat(64);
async function fixture() {
  const db=new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
    create table public.chapter_checkout_reservations(user_id uuid references auth.users(id));
    insert into auth.users values ('${first}','first@example.invalid',now()),('${second}','second@example.invalid',now());`);
  await db.exec(await readFile(new URL('./manual-requests.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('./manual-checkout-guard.sql',import.meta.url),'utf8'));
  return db;
}
test('deletion only queues after the correct account confirms the code',async()=>{
  const db=await fixture();
  try {
    await db.query('select public.experiment_issue_deletion_code($1,$2)',[first,digest]);
    await assert.rejects(db.query('select public.experiment_queue_deletion($1,$2)',[second,digest]));
    await assert.rejects(db.query('select public.experiment_queue_deletion($1,$2)',[first,'b'.repeat(64)]));
    await db.query('select public.experiment_queue_deletion($1,$2)',[first,digest]);
    await assert.rejects(db.query('select public.experiment_queue_deletion($1,$2)',[first,digest]));
    assert.equal((await db.query('select state from public.manual_account_requests')).rows[0].state,'queued');
  } finally {await db.close();}
});
test('queued requests cannot be replaced and restoration waits for completed deletion',async()=>{
  const db=await fixture();
  try {
    await db.query('select public.experiment_issue_deletion_code($1,$2)',[first,digest]);
    await db.query('select public.experiment_queue_deletion($1,$2)',[first,digest]);
    await assert.rejects(db.query('select public.experiment_issue_deletion_code($1,$2)',[first,'b'.repeat(64)]));
    await assert.rejects(db.query('select public.experiment_request_restoration($1,$2)',[second,digest]));
    await assert.rejects(db.query('select public.experiment_finalize_deletion($1)',[1]));
    await db.query('delete from auth.users where id=$1',[first]);
    await db.query('select public.experiment_finalize_deletion($1)',[1]);
    await db.query('select public.experiment_request_restoration($1,$2)',[second,digest]);
    await assert.rejects(db.query('select public.experiment_request_restoration($1,$2)',[second,digest]));
    const row=(await db.query('select original_user_id,restoration_user_id from public.manual_account_requests')).rows[0];
    assert.equal(row.original_user_id,null);assert.equal(row.restoration_user_id,second);
  } finally {await db.close();}
});
test('authenticated database users cannot call privileged queue functions',async()=>{
  const db=await fixture();
  try {
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select public.experiment_issue_deletion_code($1,$2)',[first,digest]));
    await assert.rejects(db.query('select public.experiment_request_restoration($1,$2)',[second,digest]));
  } finally {await db.exec('reset role');await db.close();}
});

test('deletion request uses the verified account email for completion notice',async()=>{
  const db=await fixture();
  try {
    await db.query('select public.experiment_issue_deletion_code($1,$2)',[first,digest]);
    assert.equal((await db.query('select completion_email from public.manual_account_requests')).rows[0].completion_email,'first@example.invalid');
    await db.query('update auth.users set email_confirmed_at=null where id=$1',[second]);
    await assert.rejects(db.query('select public.experiment_issue_deletion_code($1,$2)',[second,'b'.repeat(64)]));
  } finally {await db.close();}
});

test('a queued deletion stops new checkout reservations for that account',async()=>{
  const db=await fixture();
  try {
    await db.query('select public.experiment_issue_deletion_code($1,$2)',[first,digest]);
    await db.query('select public.experiment_queue_deletion($1,$2)',[first,digest]);
    await assert.rejects(db.query('insert into public.chapter_checkout_reservations values ($1)',[first]),/deletion request pending/);
    await db.query('insert into public.chapter_checkout_reservations values ($1)',[second]);
  } finally {await db.close();}
});

test('an orphaned restoration request requires operator review instead of silently reusing its code',async()=>{
  const db=await fixture();const third='00000000-0000-4000-8000-000000000003';
  try {
    await db.query('select public.experiment_issue_deletion_code($1,$2)',[first,digest]);
    await db.query('select public.experiment_queue_deletion($1,$2)',[first,digest]);
    await db.query('delete from auth.users where id=$1',[first]);
    await db.query('select public.experiment_finalize_deletion($1)',[1]);
    await db.query('select public.experiment_request_restoration($1,$2)',[second,digest]);
    await db.query('delete from auth.users where id=$1',[second]);
    await db.query('insert into auth.users values ($1,$2,now())',[third,'third@example.invalid']);
    await assert.rejects(db.query('select public.experiment_request_restoration($1,$2)',[third,digest]));
    const row=(await db.query('select restoration_user_id,restoration_requested_at from public.manual_account_requests')).rows[0];
    assert.equal(row.restoration_user_id,null);assert.ok(row.restoration_requested_at);
  } finally {await db.close();}
});

test('service and database cooperate without storing the recovery code',async()=>{
  const db=await fixture();
  const deps={authenticate:async token=>token==='first'?{id:first}:token==='second'?{id:second}:null,
    rateLimit:async()=>true,
    issue:async(user,hash)=>db.query('select public.experiment_issue_deletion_code($1,$2)',[user,hash]),
    queue:async(user,hash)=>db.query('select public.experiment_queue_deletion($1,$2)',[user,hash]),
    restore:async(user,hash)=>db.query('select public.experiment_request_restoration($1,$2)',[user,hash])};
  try {
    const response=await handleManualRequest({token:'first',action:'issue'},deps);
    const stored=(await db.query('select recovery_digest from public.manual_account_requests')).rows[0].recovery_digest;
    assert.notEqual(stored,response.code);
    await handleManualRequest({token:'first',action:'queue',code:response.code},deps);
    await assert.rejects(handleManualRequest({token:'second',action:'restore',code:response.code},deps));
    await db.query('delete from auth.users where id=$1',[first]);
    await db.query('select public.experiment_finalize_deletion($1)',[1]);
    assert.equal((await handleManualRequest({token:'second',action:'restore',code:response.code},deps)).status,'restoration-requested');
  } finally {await db.close();}
});
