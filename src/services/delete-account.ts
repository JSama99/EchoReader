/** The authenticated deletion service must explicitly confirm completion. */
export async function deleteAccount(baseUrl: string, accountProjectUrl: string | null, token: string): Promise<void> {
  const base = new URL(baseUrl);
  if (base.origin !== 'https://flamesigil.online' || base.username || base.password || accountProjectUrl !== 'https://kjeldkesryyxbllkxiix.supabase.co' || !token) {
    throw new Error('Account deletion is unavailable.');
  }
  const response = await fetch(new URL('/api/reader/account/delete', base.origin).toString(), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmation: 'delete-account' }),
  });
  if (!response.ok) throw new Error('Unable to delete your account. Please try again later.');
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || !('status' in result) || result.status !== 'deleted') {
    throw new Error('Account deletion has not been confirmed.');
  }
}
