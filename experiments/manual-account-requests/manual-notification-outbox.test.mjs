import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';

test('queues notices transactionally without storing a recovery code in the outbox',async()=>{
  const db=new PGlite();const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',digest='a'.repeat(64);
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      insert into auth.users values ('${a}','reader@example.invalid',now()),('${b}','new@example.invalid',now());`);
    for(const name of ['manual-requests.sql','manual-notification-outbox.sql']) await db.exec(await readFile(new URL(`./${name}`,import.meta.url),'utf8'));
    await db.query('select public.experiment_issue_deletion_code($1,$2)',[a,digest]);
    await db.query('select public.experiment_queue_deletion($1,$2)',[a,digest]);
    await db.query('delete from auth.users where id=$1',[a]);
    await db.query('select public.experiment_finalize_deletion($1)',[1]);
    await db.query('select public.experiment_request_restoration($1,$2)',[b,digest]);
    const rows=(await db.query('select * from public.manual_notification_outbox order by kind')).rows;
    assert.deepEqual(rows.map(row=>row.kind),['operator-deletion','operator-restoration','reader-deletion-complete']);
    assert.ok(rows.every(row=>!JSON.stringify(row).includes(digest)));
    const claimed=(await db.query('select * from public.experiment_claim_manual_notice()')).rows[0];
    await db.query('select public.experiment_finish_manual_notice($1,$2,$3,$4)',[claimed.request_id,claimed.kind,false,null]);
    await assert.rejects(db.query('select public.experiment_finish_manual_notice($1,$2,$3,$4)',[claimed.request_id,claimed.kind,true,'provider-id']));
    const state=(await db.query('select state from public.manual_notification_outbox where request_id=$1 and kind=$2',[claimed.request_id,claimed.kind])).rows[0].state;
    assert.equal(state,'needs-review');
    const next=(await db.query('select * from public.experiment_claim_manual_notice()')).rows[0];
    await assert.rejects(db.query('select public.experiment_finish_manual_notice($1,$2,$3,$4)',[next.request_id,next.kind,true,null]));
    await db.query('select public.experiment_finish_manual_notice($1,$2,$3,$4)',[next.request_id,next.kind,true,'provider-id']);
    const accepted=(await db.query('select state,provider_message_id,delivered_at from public.manual_notification_outbox where request_id=$1 and kind=$2',[next.request_id,next.kind])).rows[0];
    assert.deepEqual(accepted,{state:'accepted',provider_message_id:'provider-id',delivered_at:null});
    await assert.rejects(db.query('select public.experiment_record_manual_delivery($1,$2,$3)',['not-yet-recorded','event','delivered']));
    await db.query('select public.experiment_record_manual_delivery($1,$2,$3)',['provider-id','event','delivered']);
    await db.query('select public.experiment_record_manual_delivery($1,$2,$3)',['provider-id','event','delivered']);
    await db.query('select public.experiment_record_manual_delivery($1,$2,$3)',['provider-id','bounce','bounced']);
    const delivery=(await db.query('select delivered_at,delivery_issue_at from public.manual_notification_outbox where provider_message_id=$1',['provider-id'])).rows[0];
    assert.ok(delivery.delivered_at);assert.ok(delivery.delivery_issue_at);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select * from public.manual_notification_outbox'));
    await db.exec('reset role');
  } finally {await db.close();}
});

test('queues deadline reminders once without sending email',async()=>{
  const db=new PGlite();const user='00000000-0000-4000-8000-000000000001',digest='a'.repeat(64);
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      insert into auth.users values ('${user}','reader@example.invalid',now());`);
    for(const name of ['manual-requests.sql','manual-notification-outbox.sql']) await db.exec(await readFile(new URL(`./${name}`,import.meta.url),'utf8'));
    await db.query('select public.experiment_issue_deletion_code($1,$2)',[user,digest]);
    await db.query('select public.experiment_queue_deletion($1,$2)',[user,digest]);
    await db.exec("update public.manual_account_requests set queued_at=now()-interval '24 days'");
    await db.exec('select public.experiment_queue_due_notices();select public.experiment_queue_due_notices()');
    await db.exec("update public.manual_account_requests set queued_at=now()-interval '29 days'");
    await db.exec('select public.experiment_queue_due_notices()');
    await db.exec("update public.manual_account_requests set queued_at=now()-interval '31 days'");
    await db.exec('select public.experiment_queue_due_notices()');
    const kinds=(await db.query('select kind from public.manual_notification_outbox order by kind')).rows.map(row=>row.kind);
    assert.deepEqual(kinds,['operator-deletion','operator-due-2','operator-due-7','operator-overdue']);
  } finally {await db.close();}
});
