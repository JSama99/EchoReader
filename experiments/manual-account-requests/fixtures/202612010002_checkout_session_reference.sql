begin;
alter table public.chapter_checkout_reservations add column stripe_session_id text unique;
commit;
