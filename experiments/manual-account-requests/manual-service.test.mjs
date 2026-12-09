import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handleManualRequest} from './manual-service.mjs';

function fixture() {
  const calls=[];
  return {calls, authenticate:async token=>token==='good'?{id:'user'}:null,rateLimit:async()=>true,
    issue:async (...args)=>calls.push(['issue',...args]),queue:async (...args)=>calls.push(['queue',...args]),
    restore:async (...args)=>calls.push(['restore',...args])};
}
test('only verified accounts can create requests',async()=>{
  const dep=fixture();
  await assert.rejects(handleManualRequest({token:'bad',action:'issue'},dep),/Authentication required/);
  assert.equal(dep.calls.length,0);
});
test('only a digest is stored, and confirmation uses the same digest',async()=>{
  const dep=fixture();
  const created=await handleManualRequest({token:'good',action:'issue'},dep);
  assert.match(created.code,/^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(dep.calls[0][2],created.code);
  await handleManualRequest({token:'good',action:'queue',code:created.code},dep);
  assert.equal(dep.calls[0][2],dep.calls[1][2]);
});
test('recovery is submitted for the verified account and limited before database access',async()=>{
  const dep=fixture();
  dep.rateLimit=async()=>false;
  await assert.rejects(handleManualRequest({token:'good',action:'restore',code:'A'.repeat(43)},dep),/try again later/);
  assert.equal(dep.calls.length,0);
  dep.rateLimit=async()=>true;
  await handleManualRequest({token:'good',action:'restore',code:'A'.repeat(43)},dep);
  assert.equal(dep.calls[0][0],'restore');assert.equal(dep.calls[0][1],'user');
});
test('a failed issuance never returns a code',async()=>{
  const dep=fixture();dep.issue=async()=>{throw new Error('Unavailable');};
  await assert.rejects(handleManualRequest({token:'good',action:'issue'},dep),/Unavailable/);
});
