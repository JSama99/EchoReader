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
    await db.exec(await readFile(new URL('./manual-rate-limit.sql',import.meta.url),'utf8'));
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
    await db.query('select public.experiment_escrow_purchases($1,$2)',[oldUser,stored]);
    await db.query('delete from auth.users where id=$1',[oldUser]);
    await db.exec("update public.manual_account_requests set state='completed',completed_at=now()");
    assert.equal((await post('new',{action:'restore',code:issued.code})).status,200);
    await db.query('select public.experiment_claim_purchases($1,$2)',[newUser,stored]);
    const record=(await db.query('select user_id,status from public.chapter_purchases')).rows[0];
    assert.deepEqual(record,{user_id:newUser,status:'paid'});
    await assert.rejects(db.query('select public.experiment_claim_purchases($1,$2)',[newUser,stored]));
  } finally {await db.close();}
});
