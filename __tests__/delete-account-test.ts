import {deleteAccount} from '@/services/delete-account';

const productionProject='https://kjeldkesryyxbllkxiix.supabase.co';
describe('account deletion client', () => {
  afterEach(() => jest.restoreAllMocks());

  it('never sends a session token to a different origin', async () => {
    const request = jest.spyOn(global, 'fetch');
    await expect(deleteAccount('https://example.com', productionProject, 'token')).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it('never sends a test-project session to the production service', async () => {
    const request = jest.spyOn(global, 'fetch');
    await expect(deleteAccount('https://flamesigil.online', 'https://ndivpiicrqjvrdhdahut.supabase.co', 'token')).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it('does not report deletion unless the server confirms it', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ok:true,json:async()=>({status:'pending'})} as Response);
    await expect(deleteAccount('https://flamesigil.online', productionProject, 'token')).rejects.toThrow('not been confirmed');
  });

  it('accepts a confirmed response from the authenticated deletion endpoint', async () => {
    const request=jest.spyOn(global, 'fetch').mockResolvedValue({ok:true,json:async()=>({status:'deleted'})} as Response);
    await deleteAccount('https://flamesigil.online', productionProject, 'token');
    expect(request).toHaveBeenCalledWith('https://flamesigil.online/api/reader/account/delete',expect.objectContaining({method:'POST',headers:expect.objectContaining({Authorization:'Bearer token'})}));
  });
});
