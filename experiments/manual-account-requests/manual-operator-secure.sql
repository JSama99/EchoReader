-- ISOLATED EXPERIMENT ONLY. Requires Stripe reconciliation and operational review.
begin;
alter table public.manual_account_requests add column secured_purchase_count integer;
alter table public.manual_account_requests add column restored_purchase_count integer;

-- A trusted operator invokes this only after every Stripe session is reconciled.
-- The request row and escrow operation are in one database transaction.
create function public.experiment_secure_request_purchases(p_request bigint)
returns integer language plpgsql security definer set search_path='' as $$
declare req public.manual_account_requests%rowtype; n integer;
begin
  select * into req from public.manual_account_requests where request_id=p_request and state='queued' for update;
  if not found then raise exception 'Request unavailable'; end if;
  if req.secured_purchase_count is not null then return req.secured_purchase_count; end if;
  if req.original_user_id is null then raise exception 'Account already deleted without secured purchases'; end if;
  n:=public.experiment_escrow_purchases(req.original_user_id,req.recovery_digest);
  update public.manual_account_requests set secured_purchase_count=n where request_id=p_request;
  return n;
end $$;

create function public.experiment_restore_request_purchases(p_request bigint)
returns integer language plpgsql security definer set search_path='' as $$
declare req public.manual_account_requests%rowtype; n integer;
begin
  select * into req from public.manual_account_requests where request_id=p_request and state='completed' for update;
  if not found then raise exception 'Request unavailable'; end if;
  if req.restored_purchase_count is not null then return req.restored_purchase_count; end if;
  if req.restoration_user_id is null or req.restoration_requested_at is null then raise exception 'Restoration not requested'; end if;
  n:=public.experiment_claim_purchases(req.restoration_user_id,req.recovery_digest);
  update public.manual_account_requests set restored_purchase_count=n,restoration_completed_at=now() where request_id=p_request;
  return n;
end $$;

create or replace function public.experiment_finalize_deletion(p_request bigint)
returns void language plpgsql security definer set search_path='' as $$
begin
  update public.manual_account_requests r set state='completed',completed_at=now(),pending_subject_id=null
    where r.request_id=p_request and r.state='queued' and r.original_user_id is null
      and r.pending_subject_id is not null and r.secured_purchase_count is not null
      and r.secured_purchase_count=(select count(*) from public.purchase_recovery_items i where i.digest=r.recovery_digest)
      and not exists(select 1 from auth.users u where u.id=r.pending_subject_id);
  if not found then raise exception 'Deletion or purchase preservation not verified'; end if;
end $$;
revoke all on function public.experiment_secure_request_purchases(bigint) from public,anon,authenticated;
revoke all on function public.experiment_restore_request_purchases(bigint) from public,anon,authenticated;
revoke all on function public.experiment_finalize_deletion(bigint) from public,anon,authenticated;
grant execute on function public.experiment_secure_request_purchases(bigint) to service_role;
grant execute on function public.experiment_restore_request_purchases(bigint) to service_role;
grant execute on function public.experiment_finalize_deletion(bigint) to service_role;
commit;
