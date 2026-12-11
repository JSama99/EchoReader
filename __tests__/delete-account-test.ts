import {accountRequest} from '@/services/delete-account';

const project='https://kjeldkesryyxbllkxiix.supabase.co';
const site='https://flamesigil.online';
const code='A'.repeat(43);
describe('manual account request client', () => {
  afterEach(() => jest.restoreAllMocks());
  it('does not send a token to a different website or a mismatched project',async()=>{
    const request=jest.spyOn(global,'fetch');
    await expect(accountRequest('https://example.com',project,'token','issue')).rejects.toThrow();
    await expect(accountRequest(site,'https://ndivpiicrqjvrdhdahut.supabase.co','token','issue')).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
  it('requires a valid recovery code before submitting',async()=>{
    const request=jest.spyOn(global,'fetch');
    await expect(accountRequest(site,project,'token','restore','short')).rejects.toThrow('valid recovery code');
    expect(request).not.toHaveBeenCalled();
  });
  it('allows the test project only against the explicitly configured local development endpoint',async()=>{
    jest.spyOn(global,'fetch').mockResolvedValue({ok:true,json:async()=>({status:'save-code',code})} as Response);
    await expect(accountRequest('http://127.0.0.1:3107','https://ndivpiicrqjvrdhdahut.supabase.co','token','issue')).resolves.toEqual({status:'save-code',code});
    await expect(accountRequest('http://127.0.0.1:3108','https://ndivpiicrqjvrdhdahut.supabase.co','token','issue')).rejects.toThrow();
  });
  it('returns a code only after the server confirms issuance',async()=>{
    jest.spyOn(global,'fetch').mockResolvedValue({ok:true,json:async()=>({status:'save-code',code})} as Response);
    await expect(accountRequest(site,project,'token','issue')).resolves.toEqual({status:'save-code',code});
  });
  it('never treats pending or unrelated responses as deletion confirmation',async()=>{
    jest.spyOn(global,'fetch').mockResolvedValue({ok:true,json:async()=>({status:'deleted'})} as Response);
    await expect(accountRequest(site,project,'token','queue',code)).rejects.toThrow('not confirmed');
  });
  it('sends a confirmation only to the authorized endpoint',async()=>{
    const request=jest.spyOn(global,'fetch').mockResolvedValue({ok:true,json:async()=>({status:'queued'})} as Response);
    await expect(accountRequest(site,project,'token','queue',code)).resolves.toEqual({status:'queued'});
    expect(request).toHaveBeenCalledWith(`${site}/api/reader/account/requests`,expect.objectContaining({method:'POST',headers:expect.objectContaining({Authorization:'Bearer token'})}));
  });
});
