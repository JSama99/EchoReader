import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';

const oldUser='00000000-0000-4000-8000-000000000001';
const newUser='00000000-0000-4000-8000-000000000002';
const digest='a'.repeat(64);
async function fixture() {
  const db=new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create table public.chapter_checkout_reservations(user_id uuid references auth.users(id));
    create table public.chapter_purchases(checkout_session_id text primary key, user_id uuid not null references auth.users(id), status text not null);
    insert into auth.users values ('${oldUser}'), ('${newUser}');
    insert into public.chapter_purchases values ('one','${oldUser}','paid'),('two','${oldUser}','refunded');`);
  await db.exec(await readFile(new URL('./purchase-escrow.sql',import.meta.url),'utf8'));
  return db;
}

test('escrows purchases and restores the original payment statuses once',async()=>{
  const db=await fixture();
  try {
    await db.query('select public.experiment_escrow_purchases($1,$2)',[oldUser,digest]);
    await db.query('delete from auth.users where id=$1',[oldUser]);
    await db.query('select public.experiment_claim_purchases($1,$2)',[newUser,digest]);
    const records=(await db.query('select user_id,status from public.chapter_purchases order by checkout_session_id')).rows;
    assert.deepEqual(records.map(x=>x.status),['paid','refunded']);
    assert.ok(records.every(x=>x.user_id===newUser));
    await assert.rejects(db.query('select public.experiment_claim_purchases($1,$2)',[newUser,digest]));
  } finally {await db.close();}
});

test('outstanding checkout blocks escrow without modifying purchases',async()=>{
  const db=await fixture();
  try {
    await db.query('insert into public.chapter_checkout_reservations values ($1)',[oldUser]);
    await assert.rejects(db.query('select public.experiment_escrow_purchases($1,$2)',[oldUser,digest]));
    const result=await db.query('select count(*)::int as count from public.chapter_purchases where user_id=$1',[oldUser]);
    assert.equal(result.rows[0].count,2);
  } finally {await db.close();}
});

test('a bad code cannot transfer purchases',async()=>{
  const db=await fixture();
  try {
    await db.query('select public.experiment_escrow_purchases($1,$2)',[oldUser,digest]);
    await assert.rejects(db.query('select public.experiment_claim_purchases($1,$2)',[newUser,'b'.repeat(64)]));
    const result=await db.query('select count(*)::int as count from public.chapter_purchases where user_id=$1',[newUser]);
    assert.equal(result.rows[0].count,0);
  } finally {await db.close();}
});

test('a refund arriving while purchases are escrowed remains refunded after recovery',async()=>{
  const db=await fixture();
  try {
    await db.query('select public.experiment_escrow_purchases($1,$2)',[oldUser,digest]);
    await db.query("update public.chapter_purchases set status='refunded' where checkout_session_id='one'");
    await db.query('select public.experiment_claim_purchases($1,$2)',[newUser,digest]);
    const result=await db.query("select status from public.chapter_purchases where checkout_session_id='one'");
    assert.equal(result.rows[0].status,'refunded');
  } finally {await db.close();}
});

test('a regular signed-in database role cannot invoke privileged recovery functions',async()=>{
  const db=await fixture();
  try {
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select public.experiment_escrow_purchases($1,$2)',[oldUser,digest]));
    await assert.rejects(db.query('select public.experiment_claim_purchases($1,$2)',[newUser,digest]));
  } finally {await db.exec('reset role');await db.close();}
});

test('a replayed code cannot transfer purchases to a second account',async()=>{
  const db=await fixture();
  const other='00000000-0000-4000-8000-000000000003';
  try {
    await db.query('insert into auth.users values ($1)',[other]);
    await db.query('select public.experiment_escrow_purchases($1,$2)',[oldUser,digest]);
    await db.query('select public.experiment_claim_purchases($1,$2)',[newUser,digest]);
    await assert.rejects(db.query('select public.experiment_claim_purchases($1,$2)',[other,digest]));
    const result=await db.query('select count(*)::int as count from public.chapter_purchases where user_id=$1',[other]);
    assert.equal(result.rows[0].count,0);
  } finally {await db.close();}
});

test('a restored purchase can be preserved again if its new owner deletes their account',async()=>{
  const db=await fixture();const third='00000000-0000-4000-8000-000000000003',secondDigest='b'.repeat(64);
  try {
    await db.query('insert into auth.users values ($1)',[third]);
    await db.query('select public.experiment_escrow_purchases($1,$2)',[oldUser,digest]);
    await db.query('select public.experiment_claim_purchases($1,$2)',[newUser,digest]);
    await db.query('select public.experiment_escrow_purchases($1,$2)',[newUser,secondDigest]);
    await db.query('select public.experiment_claim_purchases($1,$2)',[third,secondDigest]);
    const rows=(await db.query('select user_id,status from public.chapter_purchases order by checkout_session_id')).rows;
    assert.ok(rows.every(row=>row.user_id===third));
    assert.deepEqual(rows.map(row=>row.status),['paid','refunded']);
    await assert.rejects(db.query('select public.experiment_claim_purchases($1,$2)',[newUser,digest]));
  } finally {await db.close();}
});

test('existing live webhook logic rejects a replay after a purchase changes owner',async()=>{
  const db=new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table public.chapter_purchases(checkout_session_id text primary key,payment_intent_id text,user_id uuid,chapter_id text,environment text,status text,amount_minor int,currency text);
      create table public.chapter_payment_events(event_id text primary key,event_type text);
      create table public.chapter_payment_blocks(payment_intent_id text primary key,status text);
      insert into public.chapter_purchases values ('session','intent','${newUser}','chapter-two','live','paid',499,'usd');`);
    const migration=new URL('./fixtures/202612010003_live_payment_ledger.sql',import.meta.url);
    await db.exec(await readFile(migration,'utf8'));
    await assert.rejects(db.query('select public.record_live_chapter_payment($1,$2,$3,$4,$5,$6,$7)',
      ['another-event','checkout.completed','intent','paid','session',oldUser,'chapter-two']),/Purchase identity mismatch/);
  } finally {await db.close();}
});

test('experimental payment reference accepts original replay and rejects a different reader',async()=>{
  const db=new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table public.chapter_purchases(checkout_session_id text primary key,payment_intent_id text,user_id uuid,chapter_id text,environment text,status text,amount_minor int,currency text);
      create table public.chapter_payment_events(event_id text primary key,event_type text);
      create table public.chapter_payment_blocks(payment_intent_id text primary key,status text);
      insert into public.chapter_purchases values ('session','intent','${oldUser}','chapter-two','live','paid',499,'usd');`);
    await db.exec(await readFile(new URL('./payment-replay.sql',import.meta.url),'utf8'));
    await db.query('update public.chapter_purchases set user_id=$1 where checkout_session_id=$2',[newUser,'session']);
    await db.query('select public.record_live_chapter_payment($1,$2,$3,$4,$5,$6,$7)',
      ['replay','checkout.completed','intent','paid','session',oldUser,'chapter-two']);
    await assert.rejects(db.query('select public.record_live_chapter_payment($1,$2,$3,$4,$5,$6,$7)',
      ['wrong-reader','checkout.completed','intent','paid','session',newUser,'chapter-two']),/Purchase identity mismatch/);
    await db.query('select public.record_live_chapter_payment($1,$2,$3,$4)', ['refund','charge.refunded','intent','refunded']);
    const result=await db.query("select user_id,status from public.chapter_purchases where checkout_session_id='session'");
    assert.equal(result.rows[0].user_id,newUser);
    assert.equal(result.rows[0].status,'refunded');
  } finally {await db.close();}
});

test('experimental sandbox payment replay preserves restored ownership',async()=>{
  const db=new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create table public.chapter_purchases(checkout_session_id text primary key,payment_intent_id text,user_id uuid,chapter_id text,environment text,status text,amount_minor int,currency text);
      create table public.chapter_payment_events(event_id text primary key,event_type text);
      create table public.chapter_payment_blocks(payment_intent_id text primary key,status text);
      insert into public.chapter_purchases values ('test-session','test-intent','${oldUser}','chapter-two','test','paid',499,'usd');`);
    await db.exec(await readFile(new URL('./payment-replay.sql',import.meta.url),'utf8'));
    await db.query("update public.chapter_purchases set user_id=$1 where checkout_session_id='test-session'",[newUser]);
    await db.query('select public.record_chapter_payment($1,$2,$3,$4,$5,$6,$7)',
      ['replay','checkout.completed','test-intent','paid','test-session',oldUser,'chapter-two']);
    const row=(await db.query("select user_id from public.chapter_purchases where checkout_session_id='test-session'")).rows[0];
    assert.equal(row.user_id,newUser);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select public.record_chapter_payment($1,$2,$3,$4,$5,$6,$7)',
      ['fake','checkout.completed','test-intent','paid','test-session',oldUser,'chapter-two']));
    await db.exec('reset role');
  } finally {await db.close();}
});
