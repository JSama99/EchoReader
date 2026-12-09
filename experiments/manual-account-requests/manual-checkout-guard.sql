-- ISOLATED EXPERIMENT ONLY. Not safe to deploy without Stripe reconciliation.
begin;
create function public.experiment_guard_checkout_during_deletion()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('account-delete:'||new.user_id::text,0));
  if exists(select 1 from public.manual_account_requests where original_user_id=new.user_id and state='queued') then
    raise exception 'Account deletion request pending';
  end if;
  return new;
end $$;
create trigger experiment_guard_checkout_before_insert
  before insert on public.chapter_checkout_reservations
  for each row execute function public.experiment_guard_checkout_during_deletion();

create or replace function public.experiment_queue_deletion(p_user uuid,p_digest text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('account-delete:'||p_user::text,0));
  update public.manual_account_requests set state='queued',queued_at=now()
    where original_user_id=p_user and recovery_digest=p_digest and state='issued' and created_at>=now()-interval '24 hours';
  if not found then raise exception 'Invalid or expired request'; end if;
end $$;
revoke all on function public.experiment_guard_checkout_during_deletion() from public,anon,authenticated;
revoke all on function public.experiment_queue_deletion(uuid,text) from public,anon,authenticated;
grant execute on function public.experiment_queue_deletion(uuid,text) to service_role;
commit;
