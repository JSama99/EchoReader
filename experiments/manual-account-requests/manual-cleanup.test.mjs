import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';

test('cleanup removes stale unconfirmed codes, but preserves queued requests',async()=>{
  const db=new PGlite();const first='00000000-0000-4000-8000-000000000001',second='00000000-0000-4000-8000-000000000002';
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      insert into auth.users values ('${first}','one@example.invalid',now()),('${second}','two@example.invalid',now());`);
    for(const name of ['manual-requests.sql','manual-rate-limit.sql','manual-notification-outbox.sql','manual-cleanup.sql']) await db.exec(await readFile(new URL(`./${name}`,import.meta.url),'utf8'));
    await db.query('select public.experiment_issue_deletion_code($1,$2)',[first,'a'.repeat(64)]);
    await db.query('select public.experiment_issue_deletion_code($1,$2)',[second,'b'.repeat(64)]);
    await db.query('select public.experiment_queue_deletion($1,$2)',[second,'b'.repeat(64)]);
    await db.exec("update public.manual_account_requests set created_at=now()-interval '25 hours'");
    await assert.rejects(db.query('select public.experiment_queue_deletion($1,$2)',[first,'a'.repeat(64)]));
    await db.exec('select public.experiment_cleanup_manual_requests()');
    const rows=(await db.query('select original_user_id,state from public.manual_account_requests')).rows;
    assert.deepEqual(rows,[{original_user_id:second,state:'queued'}]);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select public.experiment_cleanup_manual_requests()'));
    await db.exec('reset role');
  } finally {await db.close();}
});

test('clears temporary completion email only after delivery and the follow-up window',async()=>{
  const db=new PGlite();const first='00000000-0000-4000-8000-000000000001',second='00000000-0000-4000-8000-000000000002';
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      insert into auth.users values ('${first}','one@example.invalid',now()),('${second}','two@example.invalid',now());`);
    for(const name of ['manual-requests.sql','manual-rate-limit.sql','manual-notification-outbox.sql','manual-cleanup.sql']) await db.exec(await readFile(new URL(`./${name}`,import.meta.url),'utf8'));
    for(const [user,hash] of [[first,'a'.repeat(64)],[second,'b'.repeat(64)]]) {
      await db.query('select public.experiment_issue_deletion_code($1,$2)',[user,hash]);
      await db.query('select public.experiment_queue_deletion($1,$2)',[user,hash]);
      await db.query('delete from auth.users where id=$1',[user]);
    }
    await db.query('select public.experiment_finalize_deletion($1)',[1]);await db.query('select public.experiment_finalize_deletion($1)',[2]);
    await db.exec("update public.manual_notification_outbox set delivered_at=now()-interval '8 days' where kind='reader-deletion-complete'");
    await db.exec("update public.manual_notification_outbox set delivery_issue_at=now() where request_id=2 and kind='reader-deletion-complete'");
    await db.exec('select public.experiment_cleanup_manual_requests()');
    const rows=(await db.query('select completion_email from public.manual_account_requests order by request_id')).rows;
    assert.deepEqual(rows,[{completion_email:null},{completion_email:'two@example.invalid'}]);
  } finally {await db.close();}
});
