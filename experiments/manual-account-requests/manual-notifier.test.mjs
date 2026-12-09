import {test} from 'node:test';
import assert from 'node:assert/strict';
import {processNotice} from './manual-notifier.mjs';

test('completion notice uses a stable idempotency key and records acceptance',async()=>{
  const calls=[];
  const deps={operatorEmail:'owner@example.invalid',send:async(...x)=>calls.push(['send',...x]),markAccepted:async(...x)=>calls.push(['mark',...x])};
  await processNotice({requestId:7,kind:'reader-deletion-complete',completionEmail:'reader@example.invalid'},deps);
  assert.equal(calls[0][1].to,'reader@example.invalid');assert.equal(calls[0][2],'account-request-7-reader-deletion-complete');
  assert.deepEqual(calls[1],['mark',7,'reader-deletion-complete']);
  assert.ok(!JSON.stringify(calls).includes('recovery_digest'));
});
test('a failed send does not mark a notice as delivered',async()=>{
  let marked=false;
  await assert.rejects(processNotice({requestId:7,kind:'operator-deletion'}, {operatorEmail:'owner@example.invalid',send:async()=>{throw Error('offline');},markAccepted:async()=>{marked=true;}}));
  assert.equal(marked,false);
});
test('rejects malformed recipients and already-sent jobs',async()=>{
  const deps={operatorEmail:'a\nb@example.invalid',send:async()=>{},markAccepted:async()=>{}};
  await assert.rejects(processNotice({requestId:7,kind:'operator-deletion'},deps));
  await assert.rejects(processNotice({requestId:7,kind:'operator-deletion',acceptedAt:'now'},deps));
});
