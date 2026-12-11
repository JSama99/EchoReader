-- PRIVATE PROTOTYPE ONLY. Requires an authenticated scheduled worker.
begin;
create function public.experiment_cleanup_manual_requests()
returns void language plpgsql security definer set search_path='' as $$
begin
  -- Unconfirmed codes are short-lived and must not retain an email indefinitely.
  delete from public.manual_account_requests where state='issued' and created_at<now()-interval '24 hours';
  delete from public.manual_request_rate_limits where hour_start<now()-interval '48 hours';
  -- Retain addresses briefly after confirmed delivery for bounce follow-up.
  -- Never purge an address for an unconfirmed or problematic notice.
  update public.manual_account_requests r set completion_email=null
    where completion_email is not null and exists(select 1 from public.manual_notification_outbox o
      where o.request_id=r.request_id and o.kind='reader-deletion-complete' and o.delivered_at<now()-interval '7 days' and o.delivery_issue_at is null);
  update public.manual_account_requests r set restoration_completion_email=null
    where restoration_completion_email is not null and exists(select 1 from public.manual_notification_outbox o
      where o.request_id=r.request_id and o.kind='reader-restoration-complete' and o.delivered_at<now()-interval '7 days' and o.delivery_issue_at is null);
end $$;
revoke all on function public.experiment_cleanup_manual_requests() from public,anon,authenticated;
grant execute on function public.experiment_cleanup_manual_requests() to service_role;
commit;
