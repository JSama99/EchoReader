-- ISOLATED EXPERIMENT ONLY. No email is sent by this SQL.
begin;
create table public.manual_notification_outbox (
  request_id bigint not null references public.manual_account_requests(request_id),
  kind text not null check(kind in ('operator-deletion','reader-deletion-complete','operator-restoration','reader-restoration-complete','operator-due-7','operator-due-2','operator-overdue')),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  state text not null default 'pending' check(state in ('pending','sending','accepted','needs-review')),
  accepted_at timestamptz,
  delivered_at timestamptz,
  delivery_issue_at timestamptz,
  provider_message_id text unique check(provider_message_id is null or length(provider_message_id) between 1 and 200),
  primary key(request_id,kind)
);
alter table public.manual_notification_outbox enable row level security;
revoke all on public.manual_notification_outbox from public,anon,authenticated;
grant select on public.manual_notification_outbox to service_role;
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
  if old.restoration_completed_at is null and new.restoration_completed_at is not null then
    insert into public.manual_notification_outbox(request_id,kind) values(new.request_id,'reader-restoration-complete') on conflict do nothing;
  end if;
  return new;
end $$;
create trigger experiment_queue_manual_notice_after_update after update on public.manual_account_requests
  for each row execute function public.experiment_queue_manual_notice();

-- Never automatically re-send an ambiguous attempt. An operator must reconcile
-- stuck 'sending' or 'needs-review' jobs with the email provider first.
create function public.experiment_claim_manual_notice()
returns table(request_id bigint,kind text) language plpgsql security definer set search_path='' as $$
begin
  return query with candidate as (
    select o.request_id,o.kind from public.manual_notification_outbox o
    where o.state='pending' order by o.created_at,o.request_id for update skip locked limit 1
  ) update public.manual_notification_outbox o set state='sending',claimed_at=now()
    from candidate c where o.request_id=c.request_id and o.kind=c.kind
    returning o.request_id,o.kind;
end $$;
create function public.experiment_finish_manual_notice(p_request_id bigint,p_kind text,p_accepted boolean,p_provider_id text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_accepted is null or (p_accepted and (p_provider_id is null or length(p_provider_id) not between 1 and 200)) or (not p_accepted and p_provider_id is not null) then raise exception 'Invalid result'; end if;
  update public.manual_notification_outbox set state=case when p_accepted then 'accepted' else 'needs-review' end,
    accepted_at=case when p_accepted then now() else null end,provider_message_id=p_provider_id
    where request_id=p_request_id and kind=p_kind and state='sending';
  if not found then raise exception 'Notice not claimed'; end if;
end $$;
revoke all on function public.experiment_queue_manual_notice() from public,anon,authenticated;
revoke all on function public.experiment_claim_manual_notice() from public,anon,authenticated;
revoke all on function public.experiment_finish_manual_notice(bigint,text,boolean,text) from public,anon,authenticated;
grant execute on function public.experiment_claim_manual_notice() to service_role;
grant execute on function public.experiment_finish_manual_notice(bigint,text,boolean,text) to service_role;

create function public.experiment_queue_due_notices()
returns void language sql security definer set search_path='' as $$
  insert into public.manual_notification_outbox(request_id,kind)
    select request_id,case when queued_at<=now()-interval '30 days' then 'operator-overdue'
      when queued_at<=now()-interval '28 days' then 'operator-due-2' else 'operator-due-7' end
    from public.manual_account_requests where state='queued' and queued_at<=now()-interval '23 days'
    on conflict do nothing;
$$;
revoke all on function public.experiment_queue_due_notices() from public,anon,authenticated;
grant execute on function public.experiment_queue_due_notices() to service_role;

create table public.manual_notice_delivery_events (
  event_id text primary key check(length(event_id) between 1 and 200),
  recorded_at timestamptz not null default now()
);
alter table public.manual_notice_delivery_events enable row level security;
revoke all on public.manual_notice_delivery_events from public,anon,authenticated;
create function public.experiment_record_manual_delivery(p_provider_id text,p_event_id text,p_status text)
returns void language plpgsql security definer set search_path='' as $$
declare matching_id bigint;
begin
  if p_provider_id is null or length(p_provider_id) not between 1 and 200 or p_event_id is null or length(p_event_id) not between 1 and 200 or p_status is null or p_status not in ('delivered','bounced','complained') then raise exception 'Invalid delivery event'; end if;
  select request_id into matching_id from public.manual_notification_outbox where provider_message_id=p_provider_id and state='accepted' for update;
  if not found then raise exception 'Notice not recorded yet'; end if;
  insert into public.manual_notice_delivery_events(event_id) values(p_event_id) on conflict do nothing;
  if not found then return; end if;
  if p_status='delivered' then
    update public.manual_notification_outbox set delivered_at=coalesce(delivered_at,now()) where provider_message_id=p_provider_id;
  else
    update public.manual_notification_outbox set delivery_issue_at=coalesce(delivery_issue_at,now()) where provider_message_id=p_provider_id;
  end if;
end $$;
revoke all on function public.experiment_record_manual_delivery(text,text,text) from public,anon,authenticated;
grant execute on function public.experiment_record_manual_delivery(text,text,text) to service_role;
commit;
