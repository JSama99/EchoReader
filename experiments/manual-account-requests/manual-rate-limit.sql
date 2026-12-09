-- PRIVATE PROTOTYPE ONLY. Requires a cleanup job and deployment review.
begin;
create table public.manual_request_rate_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('issue','queue','restore')),
  hour_start timestamptz not null,
  attempts integer not null check (attempts>0),
  primary key(user_id,action,hour_start)
);
alter table public.manual_request_rate_limits enable row level security;
revoke all on public.manual_request_rate_limits from public,anon,authenticated;
create function public.experiment_allow_manual_request(p_user uuid,p_action text)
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
revoke all on function public.experiment_allow_manual_request(uuid,text) from public,anon,authenticated;
grant execute on function public.experiment_allow_manual_request(uuid,text) to service_role;
commit;
