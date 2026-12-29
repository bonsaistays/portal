-- Local stub schema for partner RLS tests. Not for production.

create extension if not exists pgcrypto;

do $$ begin
  create role anon nologin;
exception when duplicate_object then null;
end $$;
do $$ begin
  create role authenticated nologin;
exception when duplicate_object then null;
end $$;
do $$ begin
  create role service_role nologin;
exception when duplicate_object then null;
end $$;

grant usage on schema public to anon, authenticated, service_role;

create schema if not exists auth;
create schema if not exists storage;

create table if not exists auth.users (
  id uuid primary key,
  email text
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

create or replace function auth.role()
returns text
language sql
stable
as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon');
$$;

create or replace function auth.jwt()
returns jsonb
language sql
stable
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant execute on function auth.role() to anon, authenticated, service_role;
grant execute on function auth.jwt() to anon, authenticated, service_role;

create table if not exists public.properties (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text,
  city text,
  region text,
  description text,
  photos jsonb,
  thumbnail_url text,
  badge text,
  badge_type text,
  bedrooms int,
  bathrooms int,
  guests int,
  amenities jsonb,
  price int,
  airbnb_url text,
  vrbo_url text,
  ical_urls jsonb,
  guesty_listing_id text,
  owner_name text,
  owner_photo_url text,
  owner_story text,
  owner_favorite text,
  bonsai_truths jsonb,
  collection text,
  rating numeric,
  review_count int,
  str_license text,
  featured boolean,
  sort_order int,
  booking_mode text,
  screener_questions jsonb,
  wifi_name text,
  wifi_password text,
  door_code text,
  lock_type text,
  seam_device_id text,
  check_in_instructions text,
  checkout_instructions text,
  house_rules text,
  cancellation_policy text,
  brand_color text,
  logo_url text,
  host_phone text,
  active boolean default true,
  created_at timestamptz default now()
);

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  property_id uuid references public.properties(id),
  token text unique,
  guest_name text,
  guest_email text,
  check_in timestamptz not null default now(),
  check_out timestamptz not null default now() + interval '2 days',
  door_code text,
  status text default 'upcoming'
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid references public.bookings(id) on delete cascade,
  sender text not null,
  content text not null,
  read boolean default false,
  created_at timestamptz default now()
);

create table if not exists public.property_owners (
  id uuid primary key default gen_random_uuid(),
  property_id uuid references public.properties(id),
  user_id uuid
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text,
  owner uuid
);

alter table public.properties enable row level security;
alter table public.bookings enable row level security;
alter table public.messages enable row level security;
alter table storage.objects enable row level security;

create or replace function public.is_admin()
returns boolean
language sql
stable
as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false);
$$;

grant execute on function public.is_admin() to anon, authenticated, service_role;

grant select, insert, update, delete on public.properties to authenticated;
grant select, insert, update, delete on public.bookings to authenticated;
grant select, insert, update, delete on public.messages to authenticated;
grant all on public.properties to service_role;
grant all on public.bookings to service_role;
grant all on public.messages to service_role;
grant select on storage.objects to anon, authenticated;
grant insert, update, delete on storage.objects to authenticated;

create policy "admin_select_properties" on public.properties for select to authenticated using ((select public.is_admin()));
create policy "admin_insert_properties" on public.properties for insert to authenticated with check ((select public.is_admin()));
create policy "admin_update_properties" on public.properties for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admin_delete_properties" on public.properties for delete to authenticated using ((select public.is_admin()));

create policy "admin_select_bookings" on public.bookings for select to authenticated using ((select public.is_admin()));
create policy "admin_insert_bookings" on public.bookings for insert to authenticated with check ((select public.is_admin()));
create policy "admin_update_bookings" on public.bookings for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admin_delete_bookings" on public.bookings for delete to authenticated using ((select public.is_admin()));

create policy "admin_all_messages" on public.messages for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "portal_uploads_public_read" on storage.objects for select to public using (bucket_id = 'portal-uploads');
create policy "portal_uploads_admin_insert" on storage.objects for insert to authenticated with check (bucket_id = 'portal-uploads' and (select public.is_admin()));
create policy "portal_uploads_admin_update" on storage.objects for update to authenticated using (bucket_id = 'portal-uploads' and (select public.is_admin())) with check (bucket_id = 'portal-uploads' and (select public.is_admin()));
create policy "portal_uploads_admin_delete" on storage.objects for delete to authenticated using (bucket_id = 'portal-uploads' and (select public.is_admin()));

-- Minimal stay RPC so the partner migration can replace it.
create or replace function public.get_guest_stay_property(p_token text)
returns json language sql as $$ select null::json $$;

create or replace function public.get_property_booked_ranges(p_property_id uuid)
returns table (check_in timestamptz, check_out timestamptz)
language sql as $$
  select b.check_in, b.check_out from public.bookings b where b.property_id = p_property_id;
$$;

grant execute on function public.get_guest_stay_property(text) to anon, authenticated, service_role;
grant execute on function public.get_property_booked_ranges(uuid) to anon, authenticated, service_role;
