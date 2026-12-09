-- ISOLATED EXPERIMENT ONLY. No email is sent by this SQL.
begin;
create table public.manual_notification_outbox (
  request_id bigint not null references public.manual_account_requests(request_id),
  kind text not null check(kind in ('operator-deletion','reader-deletion-complete','operator-restoration')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  delivered_at timestamptz,
  primary key(request_id,kind)
);
alter table public.manual_notification_outbox enable row level security;
revoke all on public.manual_notification_outbox from public,anon,authenticated;
create function public.experiment_queue_manual_notice()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.state is distinct from new.state and new.state='queued' then
    insert into public.manual_notification_outbox(request_id,kind) values(new.request_id,'operator-deletion') on conflict do nothing;
  end if;
  if old.state is distinct from new.state and new.state='completed' then
    insert into public.manual_notification_outbox(request_id,kind) values(new.request_id,'reader-deletion-complete') on conflict do nothing;
  end if;
  if old.restoration_requested_at is null and new.restoration_requested_at is not null then
    insert into public.manual_notification_outbox(request_id,kind) values(new.request_id,'operator-restoration') on conflict do nothing;
  end if;
  return new;
end $$;
create trigger experiment_queue_manual_notice_after_update after update on public.manual_account_requests
  for each row execute function public.experiment_queue_manual_notice();
revoke all on function public.experiment_queue_manual_notice() from public,anon,authenticated;
commit;
