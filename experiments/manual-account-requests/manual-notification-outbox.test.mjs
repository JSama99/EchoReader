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
    await db.exec("update public.manual_account_requests set state='completed',completed_at=now()");
    await db.query('select public.experiment_request_restoration($1,$2)',[b,digest]);
    const rows=(await db.query('select * from public.manual_notification_outbox order by kind')).rows;
    assert.deepEqual(rows.map(row=>row.kind),['operator-deletion','operator-restoration','reader-deletion-complete']);
    assert.ok(rows.every(row=>!JSON.stringify(row).includes(digest)));
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select * from public.manual_notification_outbox'));
    await db.exec('reset role');
  } finally {await db.close();}
});
