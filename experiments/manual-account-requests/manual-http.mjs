// PRIVATE EXPERIMENT. This handler is not installed on any server.
import {handleManualRequest} from './manual-service.mjs';

const reply=(body,status)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Authorization'}});
async function readLimitedBody(request) {
  if(!request.body) return '';
  const reader=request.body.getReader();
  const parts=[];let size=0;
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done) break;
      size+=value.byteLength;
      if(size>1024) {await reader.cancel();throw new Error('Body too large');}
      parts.push(value);
    }
  } finally {reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;
  for(const part of parts) {bytes.set(part,offset);offset+=part.byteLength;}
  return new TextDecoder().decode(bytes);
}

export async function manualHttp(request,deps) {
  if(request.method!=='POST') return reply({message:'Invalid request'},405);
  const origin=request.headers.get('origin');
  if(origin && origin!=='https://flamesigil.online') return reply({message:'Invalid request'},403);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||'')) return reply({message:'Invalid request'},415);
  const bearer=/^Bearer ([^\s]+)$/.exec(request.headers.get('authorization')||'');
  if(!bearer) return reply({message:'Sign in to continue'},401);
  if(Number(request.headers.get('content-length')||0)>1024) return reply({message:'Invalid request'},413);
  let input;
  try {
    let body;
    try {body=await readLimitedBody(request);} catch {return reply({message:'Invalid request'},413);}
    input=JSON.parse(body);
    if(!input || typeof input!=='object' || Array.isArray(input) || !['issue','queue','restore'].includes(input.action)) throw Error();
    const allowed=input.action==='issue'?['action']:['action','code'];
    if(Object.keys(input).some(key=>!allowed.includes(key))) throw Error();
  } catch {return reply({message:'Invalid request'},400);}
  try {
    const result=await handleManualRequest({token:bearer[1],action:input.action,code:input.code},deps);
    return reply(result,200);
  } catch {
    // Do not reveal whether an account or recovery code exists.
    return reply({message:'Request could not be completed'},400);
  }
}
