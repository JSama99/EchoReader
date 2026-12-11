import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';

test('draft queue fits the recorded website schema and blocks future checkouts',async()=>{
  const db=new PGlite();const user='00000000-0000-4000-8000-000000000001';
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
      create schema storage;create table storage.buckets(id text primary key,name text,public boolean);
      insert into auth.users values ('${user}','reader@example.invalid',now());`);
    const migrations=['202611300001_chapter_commerce.sql','202611300002_payment_events.sql','202612010001_checkout_reservations.sql','202612010002_checkout_session_reference.sql','202612010003_live_payment_ledger.sql','202612010004_live_checkout_reservation.sql'];
    for(const name of migrations) await db.exec(await readFile(new URL(`./fixtures/${name}`,import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../../drafts/manual-queue-not-for-deployment.sql',import.meta.url),'utf8'));
    await db.exec("insert into public.chapter_products(chapter_id,chapter_number,title) values ('chapter-two',2,'Chapter Two')");
    const code='a'.repeat(64);
    await db.query('select public.manual_issue_deletion_code($1,$2)',[user,code]);
    await db.query('select public.manual_queue_deletion($1,$2)',[user,code]);
    await assert.rejects(db.query('select public.reserve_live_chapter_checkout($1,$2,$3)',[user,'chapter-two','00000000-0000-4000-8000-000000000003']),/deletion request pending/);
  } finally {await db.close();}
});

test('full private draft preserves a live purchase through deletion, recovery and a replay',async()=>{
  const db=new PGlite(),old='00000000-0000-4000-8000-000000000001',fresh='00000000-0000-4000-8000-000000000002',hash='a'.repeat(64);
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
      create schema storage;create table storage.buckets(id text primary key,name text,public boolean);
      insert into auth.users values ('${old}','old@example.invalid',now()),('${fresh}','new@example.invalid',now());`);
    const migrations=['202611300001_chapter_commerce.sql','202611300002_payment_events.sql','202612010001_checkout_reservations.sql','202612010002_checkout_session_reference.sql','202612010003_live_payment_ledger.sql','202612010004_live_checkout_reservation.sql'];
    for(const name of migrations) await db.exec(await readFile(new URL(`./fixtures/${name}`,import.meta.url),'utf8'));
    await db.exec("insert into public.chapter_products(chapter_id,chapter_number,title) values ('chapter-two',2,'Chapter Two')");
    await db.query('select public.record_live_chapter_payment($1,$2,$3,$4,$5,$6,$7)',['first','completed','intent','paid','session',old,'chapter-two']);
    await db.exec(await readFile(new URL('../../drafts/manual-workflow-not-for-deployment.sql',import.meta.url),'utf8'));
    await db.query('select public.manual_issue_deletion_code($1,$2)',[old,hash]);
    await db.query('select public.manual_queue_deletion($1,$2)',[old,hash]);
    await db.query('select public.manual_secure_request_purchases($1)',[1]);
    await db.query('delete from auth.users where id=$1',[old]);
    await db.query('select public.manual_finalize_deletion($1)',[1]);
    await db.query('select public.manual_request_restoration($1,$2)',[fresh,hash]);
    await db.query('select public.manual_restore_request_purchases($1)',[1]);
    await db.query('select public.record_live_chapter_payment($1,$2,$3,$4,$5,$6,$7)',['replay','completed','intent','paid','session',old,'chapter-two']);
    await db.query('select public.record_live_chapter_payment($1,$2,$3,$4)',['refund','refund','intent','refunded']);
    const result=(await db.query("select user_id,status from public.chapter_purchases where checkout_session_id='session'")).rows[0];
    assert.deepEqual(result,{user_id:fresh,status:'refunded'});
  } finally {await db.close();}
});
