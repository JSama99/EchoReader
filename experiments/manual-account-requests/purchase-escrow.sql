-- ISOLATED EXPERIMENT ONLY. Never apply to a live or shared database.
-- Missing: auth deletion, checkout/payment serialization, webhook replay,
-- recovery issuance UX, expiration policy and operational recovery.
begin;
alter table public.chapter_purchases alter column user_id drop not null;
create table public.purchase_recovery_codes (
  digest text primary key check (digest ~ '^[0-9a-f]{64}$'),
  claimed_at timestamptz
);
create table public.purchase_recovery_items (
  digest text not null references public.purchase_recovery_codes(digest),
  checkout_session_id text not null unique references public.chapter_purchases(checkout_session_id),
  primary key (digest, checkout_session_id)
);
alter table public.purchase_recovery_codes enable row level security;
alter table public.purchase_recovery_items enable row level security;
revoke all on public.purchase_recovery_codes, public.purchase_recovery_items from public, anon, authenticated;

-- Experiments are service-role-only. Caller must authenticate and pass a server-computed digest.
create function public.experiment_escrow_purchases(p_user uuid, p_digest text)
returns integer language plpgsql security definer set search_path='' as $$
declare count_moved integer;
begin
  if p_user is null or p_digest !~ '^[0-9a-f]{64}$' then raise exception 'Invalid recovery request'; end if;
  if not exists (select 1 from auth.users where id=p_user) then raise exception 'Unknown account'; end if;
  if exists (select 1 from public.chapter_checkout_reservations where user_id=p_user) then raise exception 'Checkout requires reconciliation'; end if;
  insert into public.purchase_recovery_codes(digest) values(p_digest);
  insert into public.purchase_recovery_items(digest,checkout_session_id)
    select p_digest,checkout_session_id from public.chapter_purchases where user_id=p_user;
  update public.chapter_purchases set user_id=null where user_id=p_user;
  get diagnostics count_moved=row_count;
  return count_moved;
end $$;

create function public.experiment_claim_purchases(p_user uuid, p_digest text)
returns integer language plpgsql security definer set search_path='' as $$
declare count_moved integer; found_digest text;
begin
  if p_user is null or p_digest !~ '^[0-9a-f]{64}$' then raise exception 'Invalid recovery request'; end if;
  if not exists (select 1 from auth.users where id=p_user) then raise exception 'Unknown account'; end if;
  select digest into found_digest from public.purchase_recovery_codes where digest=p_digest and claimed_at is null for update;
  if found_digest is null then raise exception 'Invalid or used recovery code'; end if;
  update public.chapter_purchases p set user_id=p_user
    from public.purchase_recovery_items i where i.digest=p_digest and i.checkout_session_id=p.checkout_session_id and p.user_id is null;
  get diagnostics count_moved=row_count;
  if count_moved <> (select count(*) from public.purchase_recovery_items where digest=p_digest) then raise exception 'Recovery state mismatch'; end if;
  update public.purchase_recovery_codes set claimed_at=now() where digest=p_digest;
  -- Remove the consumed digest after transfer; a missing code is not reusable,
  -- and the purchase can be escrowed again if its new owner deletes an account.
  delete from public.purchase_recovery_items where digest=p_digest;
  delete from public.purchase_recovery_codes where digest=p_digest and claimed_at is not null;
  return count_moved;
end $$;
revoke all on function public.experiment_escrow_purchases(uuid,text) from public,anon,authenticated;
revoke all on function public.experiment_claim_purchases(uuid,text) from public,anon,authenticated;
grant execute on function public.experiment_escrow_purchases(uuid,text) to service_role;
grant execute on function public.experiment_claim_purchases(uuid,text) to service_role;
commit;
