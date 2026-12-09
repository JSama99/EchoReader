-- ISOLATED EXPERIMENT ONLY. No email is sent by this SQL.
begin;
create table public.manual_notification_outbox (
  request_id bigint not null references public.manual_account_requests(request_id),
  kind text not null check(kind in ('operator-deletion','reader-deletion-complete','operator-restoration','reader-restoration-complete')),
  created_at timestamptz not null default now(),
  state text not null default 'pending' check(state in ('pending','sending','accepted','needs-review')),
  accepted_at timestamptz,
  delivered_at timestamptz,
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
  ) update public.manual_notification_outbox o set state='sending'
    from candidate c where o.request_id=c.request_id and o.kind=c.kind
    returning o.request_id,o.kind;
end $$;
create function public.experiment_finish_manual_notice(p_request_id bigint,p_kind text,p_accepted boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_accepted is null then raise exception 'Invalid result'; end if;
  update public.manual_notification_outbox set state=case when p_accepted then 'accepted' else 'needs-review' end,
    accepted_at=case when p_accepted then now() else null end
    where request_id=p_request_id and kind=p_kind and state='sending';
  if not found then raise exception 'Notice not claimed'; end if;
end $$;
revoke all on function public.experiment_queue_manual_notice() from public,anon,authenticated;
revoke all on function public.experiment_claim_manual_notice() from public,anon,authenticated;
revoke all on function public.experiment_finish_manual_notice(bigint,text,boolean) from public,anon,authenticated;
grant execute on function public.experiment_claim_manual_notice() to service_role;
grant execute on function public.experiment_finish_manual_notice(bigint,text,boolean) to service_role;
commit;
