begin;
-- Persist revocations even if they arrive before checkout completion.
create table public.chapter_payment_blocks (
  payment_intent_id text primary key,
  status text not null check (status in ('refunded','disputed'))
);
alter table public.chapter_payment_blocks enable row level security;
revoke all on public.chapter_payment_blocks from anon, authenticated;
grant all on public.chapter_payment_blocks to service_role;

create function public.record_chapter_payment(
  p_event_id text, p_event_type text, p_intent text, p_status text,
  p_session text default null, p_user uuid default null, p_chapter text default null
) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_intent,0));
  if exists(select 1 from public.chapter_payment_events where event_id=p_event_id) then return; end if;
  if p_status in ('refunded','disputed') then
    insert into public.chapter_payment_blocks values(p_intent,p_status)
      on conflict(payment_intent_id) do update set status=excluded.status;
    update public.chapter_purchases set status=p_status where payment_intent_id=p_intent;
  elsif p_status='paid' then
    insert into public.chapter_purchases(checkout_session_id,payment_intent_id,user_id,chapter_id,environment,status,amount_minor,currency)
      values(p_session,p_intent,p_user,p_chapter,'test',
        coalesce((select status from public.chapter_payment_blocks where payment_intent_id=p_intent),'paid'),499,'usd')
      on conflict(checkout_session_id) do nothing;
  else raise exception 'Invalid payment state'; end if;
  insert into public.chapter_payment_events(event_id,event_type) values(p_event_id,p_event_type);
end $$;
revoke all on function public.record_chapter_payment(text,text,text,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.record_chapter_payment(text,text,text,text,text,uuid,text) to service_role;
commit;
