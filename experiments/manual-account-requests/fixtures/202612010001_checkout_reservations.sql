begin;
-- Serializes checkout creation for a reader and chapter. Only the server writes.
create table public.chapter_checkout_reservations (
  user_id uuid not null references auth.users(id),
  chapter_id text not null references public.chapter_products(chapter_id),
  reservation_id uuid not null,
  created_at timestamptz not null default now(),
  primary key(user_id,chapter_id)
);
alter table public.chapter_checkout_reservations enable row level security;
revoke all on public.chapter_checkout_reservations from anon,authenticated;
grant all on public.chapter_checkout_reservations to service_role;
create function public.reserve_chapter_checkout(p_user uuid,p_chapter text,p_reservation uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare changed integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || p_chapter,0));
  if exists(select 1 from public.chapter_purchases where user_id=p_user and chapter_id=p_chapter and environment='test' and status='paid') then return false; end if;
  insert into public.chapter_checkout_reservations(user_id,chapter_id,reservation_id)
  values(p_user,p_chapter,p_reservation)
  on conflict(user_id,chapter_id) do nothing;
  get diagnostics changed=row_count;
  return changed=1;
end $$;
revoke all on function public.reserve_chapter_checkout(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.reserve_chapter_checkout(uuid,text,uuid) to service_role;
create function public.release_chapter_checkout(p_user uuid,p_chapter text,p_reservation uuid)
returns void language sql security definer set search_path='' as $$
  delete from public.chapter_checkout_reservations where user_id=p_user and chapter_id=p_chapter and reservation_id=p_reservation;
$$;
revoke all on function public.release_chapter_checkout(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.release_chapter_checkout(uuid,text,uuid) to service_role;
commit;
