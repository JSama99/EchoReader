// PRIVATE EXPERIMENT. Not connected to HTTP or a real database.
import {createHash, randomBytes} from 'node:crypto';

const pattern=/^[A-Za-z0-9_-]{43}$/;
const digest=code=>{
  if(typeof code!=='string' || !pattern.test(code)) throw new Error('Invalid request');
  return createHash('sha256').update('flame-sigil-purchase-recovery-v1\0').update(code).digest('hex');
};

/** Dependencies must verify the bearer token and enforce durable rate limits. */
export async function handleManualRequest({token,action,code}, {authenticate,rateLimit,issue,queue,restore}) {
  if(typeof token!=='string' || !token) throw new Error('Authentication required');
  const user=await authenticate(token);
  if(!user || typeof user.id!=='string' || !user.id) throw new Error('Authentication required');
  if(!['issue','queue','restore'].includes(action)) throw new Error('Invalid request');
  if(!await rateLimit(user.id,action)) throw new Error('Please try again later');
  if(action==='issue') {
    const generated=randomBytes(32).toString('base64url');
    await issue(user.id,digest(generated));
    return {status:'save-code',code:generated};
  }
  const hash=digest(code);
  if(action==='queue') {
    await queue(user.id,hash);
    return {status:'queued'};
  }
  await restore(user.id,hash);
  return {status:'restoration-requested'};
}
