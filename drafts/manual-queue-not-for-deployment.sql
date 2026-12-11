-- INCOMPLETE PRIVATE DRAFT: DO NOT DEPLOY. NO OPERATOR OR NOTIFICATION WORKER.
begin;
-- PRIVATE PROTOTYPE: never apply to a live or shared database.
-- Operators must not mark deletion complete until account deletion, purchase
-- preservation, notification, and the payment-replay problem are resolved.
create table public.manual_account_requests (
  request_id bigint generated always as identity primary key,
  original_user_id uuid references auth.users(id) on delete set null,
  -- Temporarily retained for a completion notice, then cleared by the operator.
  completion_email text,
  recovery_digest text not null unique check (recovery_digest ~ '^[0-9a-f]{64}$'),
  state text not null check (state in ('issued','queued','completed')),
  created_at timestamptz not null default now(),
  queued_at timestamptz,
  completed_at timestamptz,
  restoration_user_id uuid references auth.users(id) on delete set null,
  restoration_requested_at timestamptz
);
create unique index manual_account_requests_one_open_per_user
  on public.manual_account_requests(original_user_id) where state in ('issued','queued');
alter table public.manual_account_requests enable row level security;
revoke all on public.manual_account_requests from public,anon,authenticated;

-- Only a trusted service may call these functions after independently verifying
-- the user's bearer token. Raw recovery codes are never stored in this table.
create function public.manual_issue_deletion_code(p_user uuid,p_digest text)
returns void language plpgsql security definer set search_path='' as $$
declare verified_email text;
begin
  if p_user is null or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then raise exception 'Invalid request'; end if;
  select email into verified_email from auth.users where id=p_user and email_confirmed_at is not null for update;
  if verified_email is null then raise exception 'Invalid request'; end if;
  if exists(select 1 from public.manual_account_requests where original_user_id=p_user and state='queued') then raise exception 'Request already pending'; end if;
  if exists(select 1 from public.manual_account_requests where original_user_id=p_user and state='issued' and created_at > now()-interval '1 minute') then raise exception 'Please wait before requesting another code'; end if;
  delete from public.manual_account_requests where original_user_id=p_user and state='issued';
  insert into public.manual_account_requests(original_user_id,completion_email,recovery_digest,state) values(p_user,verified_email,p_digest,'issued');
end $$;

create function public.manual_queue_deletion(p_user uuid,p_digest text)
returns void language plpgsql security definer set search_path='' as $$
begin
  update public.manual_account_requests set state='queued',queued_at=now()
    where original_user_id=p_user and recovery_digest=p_digest and state='issued' and created_at>=now()-interval '24 hours';
  if not found then raise exception 'Invalid or expired request'; end if;
end $$;

create function public.manual_request_restoration(p_user uuid,p_digest text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_user is null or not exists(select 1 from auth.users where id=p_user) then raise exception 'Invalid request'; end if;
  update public.manual_account_requests set restoration_user_id=p_user,restoration_requested_at=now()
    where recovery_digest=p_digest and state='completed' and restoration_user_id is null;
  if not found then raise exception 'Invalid or unavailable recovery code'; end if;
end $$;
revoke all on function public.manual_issue_deletion_code(uuid,text) from public,anon,authenticated;
revoke all on function public.manual_queue_deletion(uuid,text) from public,anon,authenticated;
revoke all on function public.manual_request_restoration(uuid,text) from public,anon,authenticated;
grant execute on function public.manual_issue_deletion_code(uuid,text) to service_role;
grant execute on function public.manual_queue_deletion(uuid,text) to service_role;
grant execute on function public.manual_request_restoration(uuid,text) to service_role;

-- ISOLATED EXPERIMENT ONLY. Not safe to deploy without Stripe reconciliation.
create function public.manual_guard_checkout_during_deletion()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('account-delete:'||new.user_id::text,0));
  if exists(select 1 from public.manual_account_requests where original_user_id=new.user_id and state='queued') then
    raise exception 'Account deletion request pending';
  end if;
  return new;
end $$;
create trigger manual_guard_checkout_before_insert
  before insert on public.chapter_checkout_reservations
  for each row execute function public.manual_guard_checkout_during_deletion();

create or replace function public.manual_queue_deletion(p_user uuid,p_digest text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('account-delete:'||p_user::text,0));
  update public.manual_account_requests set state='queued',queued_at=now()
    where original_user_id=p_user and recovery_digest=p_digest and state='issued' and created_at>=now()-interval '24 hours';
  if not found then raise exception 'Invalid or expired request'; end if;
end $$;
revoke all on function public.manual_guard_checkout_during_deletion() from public,anon,authenticated;
revoke all on function public.manual_queue_deletion(uuid,text) from public,anon,authenticated;
grant execute on function public.manual_queue_deletion(uuid,text) to service_role;

-- PRIVATE PROTOTYPE ONLY. Requires a cleanup job and deployment review.
create table public.manual_request_rate_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('issue','queue','restore')),
  hour_start timestamptz not null,
  attempts integer not null check (attempts>0),
  primary key(user_id,action,hour_start)
);
alter table public.manual_request_rate_limits enable row level security;
revoke all on public.manual_request_rate_limits from public,anon,authenticated;
create function public.manual_allow_account_request(p_user uuid,p_action text)
returns boolean language plpgsql security definer set search_path='' as $$
declare n integer; cap integer;
begin
  if p_user is null or p_action is null or p_action not in ('issue','queue','restore') then raise exception 'Invalid request'; end if;
  cap:=case when p_action='queue' then 10 else 5 end;
  insert into public.manual_request_rate_limits(user_id,action,hour_start,attempts)
    values(p_user,p_action,date_trunc('hour',now()),1)
    on conflict(user_id,action,hour_start) do update set attempts=public.manual_request_rate_limits.attempts+1
    returning attempts into n;
  return n<=cap;
end $$;
revoke all on function public.manual_allow_account_request(uuid,text) from public,anon,authenticated;
grant execute on function public.manual_allow_account_request(uuid,text) to service_role;

-- PRIVATE PROTOTYPE ONLY. Requires an authenticated scheduled worker.
create function public.manual_cleanup_requests()
returns void language plpgsql security definer set search_path='' as $$
begin
  -- Unconfirmed codes are short-lived and must not retain an email indefinitely.
  delete from public.manual_account_requests where state='issued' and created_at<now()-interval '24 hours';
  delete from public.manual_request_rate_limits where hour_start<now()-interval '48 hours';
end $$;
revoke all on function public.manual_cleanup_requests() from public,anon,authenticated;
grant execute on function public.manual_cleanup_requests() to service_role;

-- ISOLATED EXPERIMENT ONLY. No email is sent by this SQL.
create table public.manual_notification_outbox (
  request_id bigint not null references public.manual_account_requests(request_id),
  kind text not null check(kind in ('operator-deletion','reader-deletion-complete','operator-restoration')),
  created_at timestamptz not null default now(),
  state text not null default 'pending' check(state in ('pending','sending','accepted','needs-review')),
  accepted_at timestamptz,
  delivered_at timestamptz,
  primary key(request_id,kind)
);
alter table public.manual_notification_outbox enable row level security;
revoke all on public.manual_notification_outbox from public,anon,authenticated;
create function public.manual_queue_notice()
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
create trigger manual_queue_notice_after_update after update on public.manual_account_requests
  for each row execute function public.manual_queue_notice();

-- Never automatically re-send an ambiguous attempt. An operator must reconcile
-- stuck 'sending' or 'needs-review' jobs with the email provider first.
create function public.manual_claim_notice()
returns table(request_id bigint,kind text) language plpgsql security definer set search_path='' as $$
begin
  return query with candidate as (
    select o.request_id,o.kind from public.manual_notification_outbox o
    where o.state='pending' order by o.created_at,o.request_id for update skip locked limit 1
  ) update public.manual_notification_outbox o set state='sending'
    from candidate c where o.request_id=c.request_id and o.kind=c.kind
    returning o.request_id,o.kind;
end $$;
create function public.manual_finish_notice(p_request_id bigint,p_kind text,p_accepted boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_accepted is null then raise exception 'Invalid result'; end if;
  update public.manual_notification_outbox set state=case when p_accepted then 'accepted' else 'needs-review' end,
    accepted_at=case when p_accepted then now() else null end
    where request_id=p_request_id and kind=p_kind and state='sending';
  if not found then raise exception 'Notice not claimed'; end if;
end $$;
revoke all on function public.manual_queue_notice() from public,anon,authenticated;
revoke all on function public.manual_claim_notice() from public,anon,authenticated;
revoke all on function public.manual_finish_notice(bigint,text,boolean) from public,anon,authenticated;
grant execute on function public.manual_claim_notice() to service_role;
grant execute on function public.manual_finish_notice(bigint,text,boolean) to service_role;
commit;
