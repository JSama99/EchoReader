begin;
-- Live reservations remain unavailable until this migration and the reviewed
-- live configuration are explicitly installed. Existing sandbox RPC is unchanged.
create function public.reserve_live_chapter_checkout(p_user uuid,p_chapter text,p_reservation uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare changed integer;
begin
  if p_user is null or nullif(p_chapter,'') is null or p_reservation is null then
    raise exception 'Missing checkout identity';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || p_chapter,0));
  if exists(select 1 from public.chapter_purchases where user_id=p_user and chapter_id=p_chapter and environment='live' and status='paid') then return false; end if;
  insert into public.chapter_checkout_reservations(user_id,chapter_id,reservation_id)
  values(p_user,p_chapter,p_reservation)
  on conflict(user_id,chapter_id) do nothing;
  get diagnostics changed=row_count;
  return changed=1;
end $$;
revoke all on function public.reserve_live_chapter_checkout(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.reserve_live_chapter_checkout(uuid,text,uuid) to service_role;
commit;
