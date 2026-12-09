import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';

test('limits recovery guesses by verified user and prevents role bypass',async()=>{
  const db=new PGlite();const user='00000000-0000-4000-8000-000000000001';
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema auth;create table auth.users(id uuid primary key);insert into auth.users values ('${user}');`);
    await db.exec(await readFile(new URL('./manual-rate-limit.sql',import.meta.url),'utf8'));
    for(let i=0;i<5;i++) assert.equal((await db.query('select public.experiment_allow_manual_request($1,$2) as ok',[user,'restore'])).rows[0].ok,true);
    assert.equal((await db.query('select public.experiment_allow_manual_request($1,$2) as ok',[user,'restore'])).rows[0].ok,false);
    assert.equal((await db.query('select public.experiment_allow_manual_request($1,$2) as ok',[user,'issue'])).rows[0].ok,true);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select public.experiment_allow_manual_request($1,$2)',[user,'restore']));
    await db.exec('reset role');
  } finally {await db.close();}
});
