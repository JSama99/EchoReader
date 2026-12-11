type Action = 'issue' | 'queue' | 'restore';
type Reply = {status: 'save-code'; code: string} | {status: 'queued' | 'restoration-requested'};

/** Draft client: a verified matching backend and durable rate limits are required. */
export async function accountRequest(baseUrl:string,accountProjectUrl:string|null,token:string,action:Action,code?:string):Promise<Reply> {
  const base=new URL(baseUrl);
  const production=base.origin==='https://flamesigil.online' && accountProjectUrl==='https://kjeldkesryyxbllkxiix.supabase.co';
  const localTest=typeof __DEV__!=='undefined' && __DEV__ && base.origin==='http://127.0.0.1:3107' && accountProjectUrl==='https://ndivpiicrqjvrdhdahut.supabase.co';
  if((!production && !localTest) || base.username || base.password || !token) {
    throw new Error('Account requests are unavailable.');
  }
  if(action!=='issue' && (!code || !/^[A-Za-z0-9_-]{43}$/.test(code))) throw new Error('Enter a valid recovery code.');
  const response=await fetch(new URL('/api/reader/account/requests',base.origin).toString(),{
    method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
    body:JSON.stringify(action==='issue'?{action}:{action,code}),
  });
  if(!response.ok) throw new Error('Unable to submit your request. Please try again later.');
  const result:unknown=await response.json();
  if(!result || typeof result!=='object' || !('status' in result)) throw new Error('The request was not confirmed.');
  if(action==='issue' && result.status==='save-code' && 'code' in result && typeof result.code==='string' && /^[A-Za-z0-9_-]{43}$/.test(result.code)) return {status:'save-code',code:result.code};
  if(action==='queue' && result.status==='queued') return {status:'queued'};
  if(action==='restore' && result.status==='restoration-requested') return {status:'restoration-requested'};
  throw new Error('The request was not confirmed.');
}
