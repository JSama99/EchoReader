-- INCOMPLETE PRIVATE DRAFT: DO NOT DEPLOY. NO SCHEDULER OR OPERATOR ACTIONS.
begin;
-- PRIVATE PROTOTYPE: never apply to a live or shared database.
-- Operators must not mark deletion complete until account deletion, purchase
-- preservation, notification, and the payment-replay problem are resolved.
create table public.manual_account_requests (
  request_id bigint generated always as identity primary key,
  original_user_id uuid references auth.users(id) on delete set null,
  -- Temporary checkpoint for crash recovery; clear after verified deletion.
  pending_subject_id uuid,
  -- Temporarily retained for a completion notice, then cleared by the operator.
  completion_email text,
  recovery_digest text unique check (recovery_digest is null or recovery_digest ~ '^[0-9a-f]{64}$'),
  state text not null check (state in ('issued','queued','completed')),
  created_at timestamptz not null default now(),
  queued_at timestamptz,
  completed_at timestamptz,
  restoration_user_id uuid references auth.users(id) on delete set null,
  restoration_requested_at timestamptz,
  restoration_completion_email text,
  restoration_completed_at timestamptz
);
create unique index manual_account_requests_one_open_per_user
  on public.manual_account_requests(original_user_id) where state in ('issued','queued');
alter table public.manual_account_requests enable row level security;
revoke all on public.manual_account_requests from public,anon,authenticated;
grant select on public.manual_account_requests to service_role;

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
  insert into public.manual_account_requests(original_user_id,pending_subject_id,completion_email,recovery_digest,state) values(p_user,p_user,verified_email,p_digest,'issued');
end $$;

create function public.manual_queue_deletion(p_user uuid,p_digest text)
returns void language plpgsql security definer set search_path='' as $$
begin
  update public.manual_account_requests set state='queued',queued_at=now()
    where original_user_id=p_user and recovery_digest=p_digest and state='issued' and created_at>=now()-interval '24 hours';
  if not found then raise exception 'Invalid or expired request'; end if;
end $$;

-- The operator must independently preserve purchases and reconcile Stripe first.
-- This check only prevents completion while the original auth user still exists.
create function public.manual_finalize_deletion(p_request bigint)
returns void language plpgsql security definer set search_path='' as $$
begin
  update public.manual_account_requests set state='completed',completed_at=now(),pending_subject_id=null
    where request_id=p_request and state='queued' and original_user_id is null
      and pending_subject_id is not null and not exists(select 1 from auth.users u where u.id=pending_subject_id);
  if not found then raise exception 'Deletion not verified'; end if;
end $$;

create function public.manual_request_restoration(p_user uuid,p_digest text)
returns void language plpgsql security definer set search_path='' as $$
declare verified_email text;
begin
  select email into verified_email from auth.users where id=p_user and email_confirmed_at is not null;
  if verified_email is null then raise exception 'Invalid request'; end if;
  update public.manual_account_requests set restoration_user_id=p_user,restoration_requested_at=now(),restoration_completion_email=verified_email
    where recovery_digest=p_digest and state='completed' and restoration_user_id is null and restoration_requested_at is null and restoration_completed_at is null;
  if not found then raise exception 'Invalid or unavailable recovery code'; end if;
end $$;
revoke all on function public.manual_issue_deletion_code(uuid,text) from public,anon,authenticated;
revoke all on function public.manual_queue_deletion(uuid,text) from public,anon,authenticated;
revoke all on function public.manual_request_restoration(uuid,text) from public,anon,authenticated;
revoke all on function public.manual_finalize_deletion(bigint) from public,anon,authenticated;
grant execute on function public.manual_issue_deletion_code(uuid,text) to service_role;
grant execute on function public.manual_queue_deletion(uuid,text) to service_role;
grant execute on function public.manual_request_restoration(uuid,text) to service_role;
grant execute on function public.manual_finalize_deletion(bigint) to service_role;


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
  -- Retain addresses briefly after confirmed delivery for bounce follow-up.
  -- Never purge an address for an unconfirmed or problematic notice.
  update public.manual_account_requests r set completion_email=null
    where completion_email is not null and exists(select 1 from public.manual_notification_outbox o
      where o.request_id=r.request_id and o.kind='reader-deletion-complete' and o.delivered_at<now()-interval '7 days' and o.delivery_issue_at is null);
  update public.manual_account_requests r set restoration_completion_email=null
    where restoration_completion_email is not null and exists(select 1 from public.manual_notification_outbox o
      where o.request_id=r.request_id and o.kind='reader-restoration-complete' and o.delivered_at<now()-interval '7 days' and o.delivery_issue_at is null);
end $$;
revoke all on function public.manual_cleanup_requests() from public,anon,authenticated;
grant execute on function public.manual_cleanup_requests() to service_role;


-- ISOLATED EXPERIMENT ONLY. No email is sent by this SQL.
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
  if old.restoration_completed_at is null and new.restoration_completed_at is not null then
    insert into public.manual_notification_outbox(request_id,kind) values(new.request_id,'reader-restoration-complete') on conflict do nothing;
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
  ) update public.manual_notification_outbox o set state='sending',claimed_at=now()
    from candidate c where o.request_id=c.request_id and o.kind=c.kind
    returning o.request_id,o.kind;
end $$;
create function public.manual_finish_notice(p_request_id bigint,p_kind text,p_accepted boolean,p_provider_id text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_accepted is null or (p_accepted and (p_provider_id is null or length(p_provider_id) not between 1 and 200)) or (not p_accepted and p_provider_id is not null) then raise exception 'Invalid result'; end if;
  update public.manual_notification_outbox set state=case when p_accepted then 'accepted' else 'needs-review' end,
    accepted_at=case when p_accepted then now() else null end,provider_message_id=p_provider_id
    where request_id=p_request_id and kind=p_kind and state='sending';
  if not found then raise exception 'Notice not claimed'; end if;
end $$;
revoke all on function public.manual_queue_notice() from public,anon,authenticated;
revoke all on function public.manual_claim_notice() from public,anon,authenticated;
revoke all on function public.manual_finish_notice(bigint,text,boolean,text) from public,anon,authenticated;
grant execute on function public.manual_claim_notice() to service_role;
grant execute on function public.manual_finish_notice(bigint,text,boolean,text) to service_role;

create function public.manual_queue_due_notices()
returns void language sql security definer set search_path='' as $$
  insert into public.manual_notification_outbox(request_id,kind)
    select request_id,case when queued_at<=now()-interval '30 days' then 'operator-overdue'
      when queued_at<=now()-interval '28 days' then 'operator-due-2' else 'operator-due-7' end
    from public.manual_account_requests where state='queued' and queued_at<=now()-interval '23 days'
    on conflict do nothing;
$$;
revoke all on function public.manual_queue_due_notices() from public,anon,authenticated;
grant execute on function public.manual_queue_due_notices() to service_role;

create table public.manual_notice_delivery_events (
  event_id text primary key check(length(event_id) between 1 and 200),
  recorded_at timestamptz not null default now()
);
alter table public.manual_notice_delivery_events enable row level security;
revoke all on public.manual_notice_delivery_events from public,anon,authenticated;
create function public.manual_record_notice_delivery(p_provider_id text,p_event_id text,p_status text)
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
revoke all on function public.manual_record_notice_delivery(text,text,text) from public,anon,authenticated;
grant execute on function public.manual_record_notice_delivery(text,text,text) to service_role;


-- ISOLATED EXPERIMENT ONLY. This is not a deployable migration.
-- The original reader UUID remains pseudonymous data and requires a retention review.
alter table public.chapter_purchases add column original_reader_id uuid;
update public.chapter_purchases set original_reader_id=user_id where original_reader_id is null;
create or replace function public.record_live_chapter_payment(
  p_event_id text, p_event_type text, p_intent text, p_status text,
  p_session text default null, p_user uuid default null, p_chapter text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare existing public.chapter_purchases%rowtype;
begin
  if nullif(p_event_id,'') is null or nullif(p_event_type,'') is null or nullif(p_intent,'') is null then raise exception 'Missing payment event identity'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_intent,0));
  if exists(select 1 from public.chapter_payment_events where event_id=p_event_id) then return; end if;
  if p_status in ('refunded','disputed') then
    insert into public.chapter_payment_blocks(payment_intent_id,status) values(p_intent,p_status)
      on conflict(payment_intent_id) do update set status=excluded.status;
    update public.chapter_purchases set status=p_status where payment_intent_id=p_intent and environment='live';
  elsif p_status='paid' then
    if nullif(p_session,'') is null or p_user is null or nullif(p_chapter,'') is null then raise exception 'Missing purchase identity'; end if;
    select * into existing from public.chapter_purchases where checkout_session_id=p_session;
    if found then
      if existing.payment_intent_id is distinct from p_intent or existing.original_reader_id is distinct from p_user or existing.chapter_id is distinct from p_chapter or existing.environment is distinct from 'live' then
        raise exception 'Purchase identity mismatch';
      end if;
    else
      insert into public.chapter_purchases(checkout_session_id,payment_intent_id,user_id,original_reader_id,chapter_id,environment,status,amount_minor,currency)
        values(p_session,p_intent,p_user,p_user,p_chapter,'live',coalesce((select status from public.chapter_payment_blocks where payment_intent_id=p_intent),'paid'),499,'usd');
    end if;
  else raise exception 'Invalid payment state'; end if;
  insert into public.chapter_payment_events(event_id,event_type) values(p_event_id,p_event_type);
end $$;

create or replace function public.record_chapter_payment(
  p_event_id text, p_event_type text, p_intent text, p_status text,
  p_session text default null, p_user uuid default null, p_chapter text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare existing public.chapter_purchases%rowtype;
begin
  if nullif(p_event_id,'') is null or nullif(p_event_type,'') is null or nullif(p_intent,'') is null then raise exception 'Missing payment event identity'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_intent,0));
  if exists(select 1 from public.chapter_payment_events where event_id=p_event_id) then return; end if;
  if p_status in ('refunded','disputed') then
    insert into public.chapter_payment_blocks(payment_intent_id,status) values(p_intent,p_status)
      on conflict(payment_intent_id) do update set status=excluded.status;
    update public.chapter_purchases set status=p_status where payment_intent_id=p_intent and environment='test';
  elsif p_status='paid' then
    if nullif(p_session,'') is null or p_user is null or nullif(p_chapter,'') is null then raise exception 'Missing purchase identity'; end if;
    select * into existing from public.chapter_purchases where checkout_session_id=p_session;
    if found then
      if existing.payment_intent_id is distinct from p_intent or existing.original_reader_id is distinct from p_user or existing.chapter_id is distinct from p_chapter or existing.environment is distinct from 'test' then
        raise exception 'Purchase identity mismatch';
      end if;
    else
      insert into public.chapter_purchases(checkout_session_id,payment_intent_id,user_id,original_reader_id,chapter_id,environment,status,amount_minor,currency)
        values(p_session,p_intent,p_user,p_user,p_chapter,'test',coalesce((select status from public.chapter_payment_blocks where payment_intent_id=p_intent),'paid'),499,'usd');
    end if;
  else raise exception 'Invalid payment state'; end if;
  insert into public.chapter_payment_events(event_id,event_type) values(p_event_id,p_event_type);
end $$;

revoke all on function public.record_live_chapter_payment(text,text,text,text,text,uuid,text) from public,anon,authenticated;
revoke all on function public.record_chapter_payment(text,text,text,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.record_live_chapter_payment(text,text,text,text,text,uuid,text) to service_role;
grant execute on function public.record_chapter_payment(text,text,text,text,text,uuid,text) to service_role;


-- ISOLATED EXPERIMENT ONLY. Never apply to a live or shared database.
-- Missing: auth deletion, checkout/payment serialization, webhook replay,
-- recovery issuance UX, expiration policy and operational recovery.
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
create function public.manual_escrow_purchases(p_user uuid, p_digest text)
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

create function public.manual_claim_purchases(p_user uuid, p_digest text)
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
revoke all on function public.manual_escrow_purchases(uuid,text) from public,anon,authenticated;
revoke all on function public.manual_claim_purchases(uuid,text) from public,anon,authenticated;
grant execute on function public.manual_escrow_purchases(uuid,text) to service_role;
grant execute on function public.manual_claim_purchases(uuid,text) to service_role;


-- ISOLATED EXPERIMENT ONLY. Requires Stripe reconciliation and operational review.
alter table public.manual_account_requests add column secured_purchase_count integer;
alter table public.manual_account_requests add column restored_purchase_count integer;

-- A trusted operator invokes this only after every Stripe session is reconciled.
-- The request row and escrow operation are in one database transaction.
create function public.manual_secure_request_purchases(p_request bigint)
returns integer language plpgsql security definer set search_path='' as $$
declare req public.manual_account_requests%rowtype; n integer;
begin
  select * into req from public.manual_account_requests where request_id=p_request and state='queued' for update;
  if not found then raise exception 'Request unavailable'; end if;
  if req.secured_purchase_count is not null then return req.secured_purchase_count; end if;
  if req.original_user_id is null then raise exception 'Account already deleted without secured purchases'; end if;
  n:=public.manual_escrow_purchases(req.original_user_id,req.recovery_digest);
  update public.manual_account_requests set secured_purchase_count=n where request_id=p_request;
  return n;
end $$;

-- On a failed/ambiguous auth deletion, restore access only if the original
-- auth row still exists. Locking it serializes this check with deletion.
create function public.manual_rollback_secured_request(p_request bigint)
returns boolean language plpgsql security definer set search_path='' as $$
declare req public.manual_account_requests%rowtype; n integer;
begin
  select * into req from public.manual_account_requests where request_id=p_request and state='queued' for update;
  if not found or req.secured_purchase_count is null then raise exception 'Request unavailable'; end if;
  if req.original_user_id is null then return false; end if;
  perform 1 from auth.users where id=req.original_user_id for update;
  if not found then return false; end if;
  if not exists(select 1 from public.purchase_recovery_codes where digest=req.recovery_digest and claimed_at is null) then raise exception 'Recovery state mismatch'; end if;
  update public.chapter_purchases p set user_id=req.original_user_id
    from public.purchase_recovery_items i where i.digest=req.recovery_digest and i.checkout_session_id=p.checkout_session_id and p.user_id is null;
  get diagnostics n=row_count;
  if n<>req.secured_purchase_count then raise exception 'Recovery state mismatch'; end if;
  delete from public.purchase_recovery_items where digest=req.recovery_digest;
  delete from public.purchase_recovery_codes where digest=req.recovery_digest and claimed_at is null;
  update public.manual_account_requests set secured_purchase_count=null where request_id=p_request;
  return true;
end $$;

create function public.manual_restore_request_purchases(p_request bigint)
returns integer language plpgsql security definer set search_path='' as $$
declare req public.manual_account_requests%rowtype; n integer;
begin
  select * into req from public.manual_account_requests where request_id=p_request and state='completed' for update;
  if not found then raise exception 'Request unavailable'; end if;
  if req.restored_purchase_count is not null then return req.restored_purchase_count; end if;
  if req.restoration_user_id is null or req.restoration_requested_at is null then raise exception 'Restoration not requested'; end if;
  n:=public.manual_claim_purchases(req.restoration_user_id,req.recovery_digest);
  update public.manual_account_requests set restored_purchase_count=n,restoration_completed_at=now(),recovery_digest=null where request_id=p_request;
  return n;
end $$;

create or replace function public.manual_finalize_deletion(p_request bigint)
returns void language plpgsql security definer set search_path='' as $$
begin
  update public.manual_account_requests r set state='completed',completed_at=now(),pending_subject_id=null
    where r.request_id=p_request and r.state='queued' and r.original_user_id is null
      and r.pending_subject_id is not null and r.secured_purchase_count is not null
      and r.secured_purchase_count=(select count(*) from public.purchase_recovery_items i where i.digest=r.recovery_digest)
      and not exists(select 1 from auth.users u where u.id=r.pending_subject_id);
  if not found then raise exception 'Deletion or purchase preservation not verified'; end if;
end $$;
revoke all on function public.manual_secure_request_purchases(bigint) from public,anon,authenticated;
revoke all on function public.manual_restore_request_purchases(bigint) from public,anon,authenticated;
revoke all on function public.manual_rollback_secured_request(bigint) from public,anon,authenticated;
revoke all on function public.manual_finalize_deletion(bigint) from public,anon,authenticated;
grant execute on function public.manual_secure_request_purchases(bigint) to service_role;
grant execute on function public.manual_restore_request_purchases(bigint) to service_role;
grant execute on function public.manual_rollback_secured_request(bigint) to service_role;
grant execute on function public.manual_finalize_deletion(bigint) to service_role;

commit;
