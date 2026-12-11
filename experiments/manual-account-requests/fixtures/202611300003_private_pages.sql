begin;
create table public.chapter_pages (
  chapter_id text not null references public.chapter_products(chapter_id),
  page_number integer not null check(page_number > 0),
  object_path text not null unique,
  alt_text text not null,
  primary key(chapter_id,page_number)
);
alter table public.chapter_pages enable row level security;
revoke all on public.chapter_pages from anon,authenticated;
grant all on public.chapter_pages to service_role;
commit;
