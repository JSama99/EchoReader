import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {manualHttp} from './manual-http.mjs';

const oldUser='00000000-0000-4000-8000-000000000001';
const newUser='00000000-0000-4000-8000-000000000002';
test('synthetic request, manual account deletion and manual purchase recovery',async()=>{
  const db=new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      create table public.chapter_checkout_reservations(user_id uuid references auth.users(id));
      create table public.chapter_purchases(checkout_session_id text primary key,user_id uuid not null references auth.users(id),status text not null);
      insert into auth.users values ('${oldUser}','first@example.invalid',now()),('${newUser}','second@example.invalid',now());
      insert into public.chapter_purchases values ('sale','${oldUser}','paid');`);
    await db.exec(await readFile(new URL('./manual-requests.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('./manual-checkout-guard.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('./purchase-escrow.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('./manual-operator-secure.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('./manual-rate-limit.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('./manual-notification-outbox.sql',import.meta.url),'utf8'));
    const deps={authenticate:async token=>token==='old'?{id:oldUser}:token==='new'?{id:newUser}:null,
      rateLimit:async(user,action)=>(await db.query('select public.experiment_allow_manual_request($1,$2) as allowed',[user,action])).rows[0].allowed,
      issue:async(user,digest)=>db.query('select public.experiment_issue_deletion_code($1,$2)',[user,digest]),
      queue:async(user,digest)=>db.query('select public.experiment_queue_deletion($1,$2)',[user,digest]),
      restore:async(user,digest)=>db.query('select public.experiment_request_restoration($1,$2)',[user,digest])};
    const post=(token,body)=>manualHttp(new Request('https://flamesigil.online/api/reader/account/requests',{
      method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body),
    }),deps);
    const issued=await (await post('old',{action:'issue'})).json();
    assert.equal((await post('old',{action:'queue',code:issued.code})).status,200);
    const stored=(await db.query('select recovery_digest from public.manual_account_requests')).rows[0].recovery_digest;
    // A trusted operator carries out these steps; this test is not an operator interface.
    await assert.rejects(db.query('select public.experiment_finalize_deletion($1)',[1]));
    await db.query('select public.experiment_secure_request_purchases($1)',[1]);
    assert.equal((await db.query('select public.experiment_secure_request_purchases($1) as count',[1])).rows[0].count,1);
    assert.equal((await db.query('select public.experiment_rollback_secured_request($1) as restored',[1])).rows[0].restored,true);
    assert.equal((await db.query("select user_id from public.chapter_purchases where checkout_session_id='sale'")).rows[0].user_id,oldUser);
    await db.query('select public.experiment_secure_request_purchases($1)',[1]);
    await db.query('delete from auth.users where id=$1',[oldUser]);
    assert.equal((await db.query('select public.experiment_rollback_secured_request($1) as restored',[1])).rows[0].restored,false);
    await db.query('select public.experiment_finalize_deletion($1)',[1]);
    assert.equal((await post('new',{action:'restore',code:issued.code})).status,200);
    await db.query('select public.experiment_restore_request_purchases($1)',[1]);
    assert.equal((await db.query('select public.experiment_restore_request_purchases($1) as count',[1])).rows[0].count,1);
    const record=(await db.query('select user_id,status from public.chapter_purchases')).rows[0];
    assert.deepEqual(record,{user_id:newUser,status:'paid'});
    assert.equal((await db.query('select recovery_digest from public.manual_account_requests')).rows[0].recovery_digest,null);
    assert.equal((await db.query('select count(*)::int as count from public.purchase_recovery_codes')).rows[0].count,0);
    const notices=(await db.query('select kind from public.manual_notification_outbox order by kind')).rows.map(row=>row.kind);
    assert.deepEqual(notices,['operator-deletion','operator-restoration','reader-deletion-complete','reader-restoration-complete']);
    await assert.rejects(db.query('select public.experiment_claim_purchases($1,$2)',[newUser,stored]));
    await assert.rejects(db.query('select public.experiment_request_restoration($1,$2)',[newUser,stored]));
  } finally {await db.close();}
});

test('cannot finalize an account that was deleted before securing purchases',async()=>{
  const db=new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      create table public.chapter_checkout_reservations(user_id uuid references auth.users(id));
      create table public.chapter_purchases(checkout_session_id text primary key,user_id uuid not null references auth.users(id),status text not null);
      insert into auth.users values ('${oldUser}','first@example.invalid',now());`);
    for(const name of ['manual-requests.sql','purchase-escrow.sql','manual-operator-secure.sql']) await db.exec(await readFile(new URL(`./${name}`,import.meta.url),'utf8'));
    await db.query('select public.experiment_issue_deletion_code($1,$2)',[oldUser,'a'.repeat(64)]);
    await db.query('select public.experiment_queue_deletion($1,$2)',[oldUser,'a'.repeat(64)]);
    await db.query('delete from auth.users where id=$1',[oldUser]);
    await assert.rejects(db.query('select public.experiment_finalize_deletion($1)',[1]),/purchase preservation not verified/);
    assert.equal((await db.query('select state from public.manual_account_requests')).rows[0].state,'queued');
  } finally {await db.close();}
});
