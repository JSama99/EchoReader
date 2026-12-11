-- PRIVATE PROTOTYPE: never apply to a live or shared database.
-- Operators must not mark deletion complete until account deletion, purchase
-- preservation, notification, and the payment-replay problem are resolved.
begin;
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
create function public.experiment_issue_deletion_code(p_user uuid,p_digest text)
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

create function public.experiment_queue_deletion(p_user uuid,p_digest text)
returns void language plpgsql security definer set search_path='' as $$
begin
  update public.manual_account_requests set state='queued',queued_at=now()
    where original_user_id=p_user and recovery_digest=p_digest and state='issued' and created_at>=now()-interval '24 hours';
  if not found then raise exception 'Invalid or expired request'; end if;
end $$;

-- The operator must independently preserve purchases and reconcile Stripe first.
-- This check only prevents completion while the original auth user still exists.
create function public.experiment_finalize_deletion(p_request bigint)
returns void language plpgsql security definer set search_path='' as $$
begin
  update public.manual_account_requests set state='completed',completed_at=now(),pending_subject_id=null
    where request_id=p_request and state='queued' and original_user_id is null
      and pending_subject_id is not null and not exists(select 1 from auth.users u where u.id=pending_subject_id);
  if not found then raise exception 'Deletion not verified'; end if;
end $$;

create function public.experiment_request_restoration(p_user uuid,p_digest text)
returns void language plpgsql security definer set search_path='' as $$
declare verified_email text;
begin
  select email into verified_email from auth.users where id=p_user and email_confirmed_at is not null;
  if verified_email is null then raise exception 'Invalid request'; end if;
  update public.manual_account_requests set restoration_user_id=p_user,restoration_requested_at=now(),restoration_completion_email=verified_email
    where recovery_digest=p_digest and state='completed' and restoration_user_id is null and restoration_requested_at is null and restoration_completed_at is null;
  if not found then raise exception 'Invalid or unavailable recovery code'; end if;
end $$;
revoke all on function public.experiment_issue_deletion_code(uuid,text) from public,anon,authenticated;
revoke all on function public.experiment_queue_deletion(uuid,text) from public,anon,authenticated;
revoke all on function public.experiment_request_restoration(uuid,text) from public,anon,authenticated;
revoke all on function public.experiment_finalize_deletion(bigint) from public,anon,authenticated;
grant execute on function public.experiment_issue_deletion_code(uuid,text) to service_role;
grant execute on function public.experiment_queue_deletion(uuid,text) to service_role;
grant execute on function public.experiment_request_restoration(uuid,text) to service_role;
grant execute on function public.experiment_finalize_deletion(bigint) to service_role;
commit;
