import {test} from 'node:test';
import assert from 'node:assert/strict';
import {manualHttp} from './manual-http.mjs';

const dependencies={authenticate:async token=>token==='valid'?{id:'reader'}:null,rateLimit:async()=>true,
  issue:async()=>{},queue:async()=>{},restore:async()=>{}};
const post=(body,headers={})=>new Request('https://flamesigil.online/api/reader/account/requests',{
  method:'POST',headers:{authorization:'Bearer valid','content-type':'application/json',...headers},body:JSON.stringify(body),
});
test('issues a recovery code only over authenticated requests and disables caching',async()=>{
  const res=await manualHttp(post({action:'issue'}),dependencies);
  assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');
  assert.match((await res.json()).code,/^[A-Za-z0-9_-]{43}$/);
});
test('rejects a foreign origin and malformed credentials',async()=>{
  assert.equal((await manualHttp(post({action:'issue'},{origin:'https://other.example'}),dependencies)).status,403);
  assert.equal((await manualHttp(post({action:'issue'},{authorization:'Basic x'}),dependencies)).status,401);
});
test('does not accept attacker-selected account IDs or oversized requests',async()=>{
  assert.equal((await manualHttp(post({action:'issue',userId:'other'}),dependencies)).status,400);
  assert.equal((await manualHttp(post({action:'restore',code:'x'.repeat(1100)}),dependencies)).status,413);
});
test('returns the same generic message for an invalid user and an invalid code',async()=>{
  const unauth=await manualHttp(post({action:'issue'},{authorization:'Bearer invalid'}),dependencies);
  const badCode=await manualHttp(post({action:'restore',code:'bad'}),dependencies);
  assert.deepEqual(await unauth.json(),await badCode.json());
});
