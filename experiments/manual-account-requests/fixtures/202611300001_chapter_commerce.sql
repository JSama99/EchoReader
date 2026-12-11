-- Website commerce ledger. Additive; does not replace EchoReader's existing schema.
-- Apply only to the verified shared project after reviewing the migration.
begin;
create table public.chapter_products (
  chapter_id text primary key,
  chapter_number integer not null unique check (chapter_number > 1),
  title text not null,
  published boolean not null default false,
  release_at timestamptz,
  price_minor integer not null default 499 check (price_minor = 499),
  currency text not null default 'usd' check (currency = 'usd'),
  stripe_test_price_id text unique,
  stripe_live_price_id text unique
);
create table public.chapter_purchases (
  checkout_session_id text primary key,
  payment_intent_id text not null unique,
  user_id uuid not null references auth.users(id),
  chapter_id text not null references public.chapter_products(chapter_id),
  environment text not null check (environment in ('test','live')),
  status text not null check (status in ('paid','refunded','disputed')),
  amount_minor integer not null check (amount_minor = 499),
  currency text not null check (currency = 'usd'),
  created_at timestamptz not null default now()
);
create index chapter_purchases_reader on public.chapter_purchases(user_id,chapter_id,environment);
create table public.chapter_payment_events (
  event_id text primary key,
  event_type text not null,
  processed_at timestamptz not null default now()
);
alter table public.chapter_products enable row level security;
alter table public.chapter_purchases enable row level security;
alter table public.chapter_payment_events enable row level security;
revoke all on public.chapter_products, public.chapter_purchases, public.chapter_payment_events from anon, authenticated;
grant select on public.chapter_products, public.chapter_purchases to authenticated;
grant all on public.chapter_products, public.chapter_purchases, public.chapter_payment_events to service_role;
create policy chapter_products_released on public.chapter_products for select to authenticated
  using (published and (release_at is null or release_at <= now()));
create policy chapter_purchases_own on public.chapter_purchases for select to authenticated
  using (user_id = auth.uid());
-- No client write policies. Only verified server payment events can grant access.
-- Private pages have no reader storage policy: delivery must check the purchase first.
insert into storage.buckets(id,name,public) values ('paid-chapter-pages','paid-chapter-pages',false);
commit;
