-- PRIVATE PROTOTYPE ONLY. Requires an authenticated scheduled worker.
begin;
create function public.experiment_cleanup_manual_requests()
returns void language plpgsql security definer set search_path='' as $$
begin
  -- Unconfirmed codes are short-lived and must not retain an email indefinitely.
  delete from public.manual_account_requests where state='issued' and created_at<now()-interval '24 hours';
  delete from public.manual_request_rate_limits where hour_start<now()-interval '48 hours';
end $$;
revoke all on function public.experiment_cleanup_manual_requests() from public,anon,authenticated;
grant execute on function public.experiment_cleanup_manual_requests() to service_role;
commit;
