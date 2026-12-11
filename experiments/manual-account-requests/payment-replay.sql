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
