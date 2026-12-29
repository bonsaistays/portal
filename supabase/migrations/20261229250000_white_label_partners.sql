-- =============================================================================
-- White-label partner organizations
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Idempotent. Safe to re-run. Review, then apply once in the SQL editor
-- (or `supabase db push`) AFTER this PR is approved. Do not apply from CI
-- against production until that review is complete.
--
-- What this does
--   1. Adds `partners` (name, slug, logo, colors, support contact, and a
--      future custom_domain column) and `partner_users` (staff linked to a
--      partner). Bonsai creates those staff logins manually in v1.
--   2. Adds `properties.partner_id`. Existing rows belong to the default
--      Bonsai Stays org, so current listings and guest stays keep working.
--   3. Adds guest-content columns used by partner guidebooks: welcome,
--      parking, local tips. Existing Bonsai pages ignore empty values.
--   4. RLS: partner staff see only their org's partner row, properties,
--      bookings, and messages. Bonsai admins (is_admin) see all.
--      anon still cannot SELECT properties, bookings, or partners directly.
--   5. Public partner branding and guidebook RPCs omit door codes, wifi
--      passwords, lock ids, and other secrets.
--   6. public_properties stays Bonsai-only so partner homes never appear on
--      the Bonsai shop, booking, or listing pages.
--   7. Partner staff may upload logos under portal-uploads/partners/<id>/.
--
-- v1 guest URLs are /p/<partner-slug>/ only. There are no custom domains in
-- v1; custom_domain is stored for a later paid add-on and is not routed.
-- There is no public partner signup route. Bonsai creates partner staff
-- logins manually; self-serve partner signup is a future phase.
-- =============================================================================

begin;

-- ── partners ────────────────────────────────────────────────────────────────

create table if not exists public.partners (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  slug            text not null,
  logo_url        text,
  primary_color   text not null default '#0B1F14',
  accent_color    text not null default '#C9A86C',
  support_email   text,
  support_phone   text,
  custom_domain   text,
  is_default      boolean not null default false,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint partners_slug_format check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  constraint partners_primary_color_format check (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  constraint partners_accent_color_format check (accent_color ~ '^#[0-9A-Fa-f]{6}$')
);

create unique index if not exists partners_slug_key on public.partners (slug);
create unique index if not exists partners_custom_domain_key
  on public.partners (lower(custom_domain))
  where custom_domain is not null and length(trim(custom_domain)) > 0;
create unique index if not exists partners_one_default
  on public.partners (is_default)
  where is_default;

comment on table public.partners is
  'White-label organizations. The default row is Bonsai Stays. custom_domain is unused in v1 and reserved for a future paid add-on.';

comment on column public.partners.custom_domain is
  'Future paid add-on. v1 partners use /p/<slug>/ only; this column is not routed.';

insert into public.partners (
  id, name, slug, logo_url, primary_color, accent_color,
  support_email, support_phone, is_default, active
)
values (
  'a0000000-0000-4000-8000-000000000001',
  'Bonsai Stays',
  'bonsai-stays',
  '/PhotosLogos/Logo White.png',
  '#0B1F14',
  '#C9A86C',
  'guests@bonsaistays.com',
  null,
  true,
  true
)
on conflict (id) do update
  set name = excluded.name,
      slug = excluded.slug,
      is_default = true,
      active = true,
      updated_at = now();

-- ── partner_users ───────────────────────────────────────────────────────────

create table if not exists public.partner_users (
  id          uuid primary key default gen_random_uuid(),
  partner_id  uuid not null references public.partners(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null default 'staff' check (role in ('staff', 'manager')),
  created_at  timestamptz not null default now(),
  unique (partner_id, user_id)
);

create index if not exists partner_users_user_id_idx on public.partner_users (user_id);

comment on table public.partner_users is
  'Staff accounts for a partner org. Authorization uses this table, not user_metadata. Bonsai creates these logins manually in v1; there is no public partner signup.';

-- ── properties: partner ownership + guest content ───────────────────────────

alter table public.properties
  add column if not exists partner_id uuid references public.partners(id);

alter table public.properties
  add column if not exists welcome_message text;

alter table public.properties
  add column if not exists parking_info text;

alter table public.properties
  add column if not exists local_tips text;

update public.properties
   set partner_id = 'a0000000-0000-4000-8000-000000000001'
 where partner_id is null;

alter table public.properties
  alter column partner_id set default 'a0000000-0000-4000-8000-000000000001';

alter table public.properties
  alter column partner_id set not null;

create index if not exists properties_partner_id_idx on public.properties (partner_id);

comment on column public.properties.partner_id is
  'Owning partner org. Existing Bonsai homes use the default Bonsai Stays partner.';

-- ── Helpers ─────────────────────────────────────────────────────────────────

create or replace function public.current_partner_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select pu.partner_id
  from public.partner_users pu
  where pu.user_id = (select auth.uid())
  order by pu.created_at
  limit 1;
$$;

comment on function public.current_partner_id() is
  'Partner org id for the signed-in staff user. Null when the caller is not partner staff.';

revoke all on function public.current_partner_id() from public, anon;
grant execute on function public.current_partner_id() to authenticated, service_role;

create or replace function public.is_partner_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_partner_id() is not null;
$$;

revoke all on function public.is_partner_staff() from public, anon;
grant execute on function public.is_partner_staff() to authenticated, service_role;

create or replace function public.partner_owns_property(p_property_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.properties p
    where p.id = p_property_id
      and p.partner_id = public.current_partner_id()
  );
$$;

comment on function public.partner_owns_property(uuid) is
  'True when the signed-in partner staff member belongs to the org that owns the property.';

revoke all on function public.partner_owns_property(uuid) from public, anon;
grant execute on function public.partner_owns_property(uuid) to authenticated, service_role;

create or replace function public.default_partner_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.partners where is_default is true limit 1;
$$;

revoke all on function public.default_partner_id() from public;
grant execute on function public.default_partner_id() to anon, authenticated, service_role;

create or replace function public.is_default_partner_property(p_property_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.properties p
    where p.id = p_property_id
      and p.partner_id = public.default_partner_id()
  );
$$;

revoke all on function public.is_default_partner_property(uuid) from public;
grant execute on function public.is_default_partner_property(uuid) to anon, authenticated, service_role;

-- Keep partner_id inside the caller's org. Admins and service_role may reassign.
create or replace function public.protect_property_partner_id()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon')
     or (select public.is_admin())
     or (select auth.role()) = 'service_role' then
    if new.partner_id is null then
      new.partner_id := public.default_partner_id();
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    if public.current_partner_id() is null then
      raise exception 'Not allowed to create properties';
    end if;
    new.partner_id := public.current_partner_id();
    return new;
  end if;

  if new.partner_id is distinct from old.partner_id then
    raise exception 'Cannot move a property to another organization';
  end if;

  if old.partner_id is distinct from public.current_partner_id() then
    raise exception 'Cannot edit another organization''s property';
  end if;

  return new;
end;
$$;

drop trigger if exists protect_property_partner_id on public.properties;
create trigger protect_property_partner_id
  before insert or update on public.properties
  for each row
  execute procedure public.protect_property_partner_id();

create or replace function public.touch_partners_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists touch_partners_updated_at on public.partners;
create trigger touch_partners_updated_at
  before update on public.partners
  for each row
  execute procedure public.touch_partners_updated_at();

-- Partners cannot flip is_default or slug through the client API.
create or replace function public.protect_partner_columns()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon')
     or (select public.is_admin())
     or (select auth.role()) = 'service_role' then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.slug is distinct from old.slug
     or new.is_default is distinct from old.is_default
     or new.active is distinct from old.active
     or new.custom_domain is distinct from old.custom_domain
     or new.created_at is distinct from old.created_at
  then
    raise exception 'Partners cannot change protected organization fields';
  end if;

  if new.primary_color !~ '^#[0-9A-Fa-f]{6}$'
     or new.accent_color !~ '^#[0-9A-Fa-f]{6}$' then
    raise exception 'Colors must be hex values like #1B3A4B';
  end if;

  return new;
end;
$$;

drop trigger if exists protect_partner_columns on public.partners;
create trigger protect_partner_columns
  before update on public.partners
  for each row
  execute procedure public.protect_partner_columns();

-- ── partners RLS ────────────────────────────────────────────────────────────

alter table public.partners enable row level security;

revoke all on table public.partners from anon, public;
grant select, insert, update, delete on table public.partners to authenticated;
grant all on table public.partners to service_role;

drop policy if exists "admin_all_partners" on public.partners;
drop policy if exists "partner_select_own" on public.partners;
drop policy if exists "partner_update_own" on public.partners;

create policy "admin_all_partners"
  on public.partners
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "partner_select_own"
  on public.partners
  for select
  to authenticated
  using (id = (select public.current_partner_id()));

create policy "partner_update_own"
  on public.partners
  for update
  to authenticated
  using (id = (select public.current_partner_id()) and is_default is not true)
  with check (id = (select public.current_partner_id()) and is_default is not true);

-- ── partner_users RLS ───────────────────────────────────────────────────────

alter table public.partner_users enable row level security;

revoke all on table public.partner_users from anon, public;
grant select, insert, update, delete on table public.partner_users to authenticated;
grant all on table public.partner_users to service_role;

drop policy if exists "admin_all_partner_users" on public.partner_users;
drop policy if exists "partner_users_select_own" on public.partner_users;
drop policy if exists "partner_users_select_org" on public.partner_users;

create policy "admin_all_partner_users"
  on public.partner_users
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "partner_users_select_own"
  on public.partner_users
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "partner_users_select_org"
  on public.partner_users
  for select
  to authenticated
  using (partner_id = (select public.current_partner_id()));

-- ── properties RLS for partner staff ────────────────────────────────────────

drop policy if exists "partner_select_properties" on public.properties;
drop policy if exists "partner_insert_properties" on public.properties;
drop policy if exists "partner_update_properties" on public.properties;
drop policy if exists "partner_delete_properties" on public.properties;

create policy "partner_select_properties"
  on public.properties
  for select
  to authenticated
  using (partner_id = (select public.current_partner_id()));

create policy "partner_insert_properties"
  on public.properties
  for insert
  to authenticated
  with check (partner_id = (select public.current_partner_id()));

create policy "partner_update_properties"
  on public.properties
  for update
  to authenticated
  using (partner_id = (select public.current_partner_id()))
  with check (partner_id = (select public.current_partner_id()));

create policy "partner_delete_properties"
  on public.properties
  for delete
  to authenticated
  using (partner_id = (select public.current_partner_id()));

-- ── bookings / messages for partner staff ───────────────────────────────────

drop policy if exists "partner_select_bookings" on public.bookings;
drop policy if exists "partner_select_messages" on public.messages;
drop policy if exists "partner_insert_messages" on public.messages;
drop policy if exists "partner_update_messages" on public.messages;

create policy "partner_select_bookings"
  on public.bookings
  for select
  to authenticated
  using (property_id is not null and (select public.partner_owns_property(property_id)));

create policy "partner_select_messages"
  on public.messages
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.bookings b
      where b.id = booking_id
        and public.partner_owns_property(b.property_id)
    )
  );

create policy "partner_insert_messages"
  on public.messages
  for insert
  to authenticated
  with check (
    sender = 'admin'
    and exists (
      select 1
      from public.bookings b
      where b.id = booking_id
        and public.partner_owns_property(b.property_id)
    )
  );

create policy "partner_update_messages"
  on public.messages
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.bookings b
      where b.id = booking_id
        and public.partner_owns_property(b.property_id)
    )
  )
  with check (
    exists (
      select 1
      from public.bookings b
      where b.id = booking_id
        and public.partner_owns_property(b.property_id)
    )
  );

-- ── public_properties: Bonsai listings only ─────────────────────────────────

drop view if exists public.public_properties;

create view public.public_properties
with (security_barrier = true, security_invoker = false)
as
select
  p.id,
  p.name,
  p.address,
  p.city,
  p.region,
  p.description,
  p.photos,
  p.thumbnail_url,
  p.badge,
  p.badge_type,
  p.bedrooms,
  p.bathrooms,
  p.guests,
  p.amenities,
  p.price,
  p.airbnb_url,
  p.vrbo_url,
  p.ical_urls,
  p.guesty_listing_id,
  p.owner_name,
  p.owner_photo_url,
  p.owner_story,
  p.owner_favorite,
  p.bonsai_truths,
  p.collection,
  p.rating,
  p.review_count,
  p.str_license,
  p.featured,
  p.sort_order,
  p.booking_mode,
  p.screener_questions,
  p.active
from public.properties p
where p.active is true
  and p.partner_id = public.default_partner_id();

comment on view public.public_properties is
  'Public listing surface for the default Bonsai org. Active Bonsai properties only. Omits secrets and partner homes.';

revoke all on public.public_properties from public, anon, authenticated;
grant select on public.public_properties to anon, authenticated, service_role;

-- Availability calendar: Bonsai public booking only.
create or replace function public.get_property_booked_ranges(p_property_id uuid)
returns table (check_in timestamptz, check_out timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select b.check_in, b.check_out
  from public.bookings b
  where p_property_id is not null
    and b.property_id = p_property_id
    and public.is_default_partner_property(p_property_id)
    and coalesce(b.status, '') <> 'cancelled'
    and b.check_out >= (current_date - interval '1 day')
  order by b.check_in;
$$;

-- ── Guest stay property payload, with partner branding ──────────────────────

create or replace function public.get_guest_stay_property(p_token text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_property_id uuid;
  v_result json;
begin
  if p_token is null or length(trim(p_token)) < 16 then
    return null;
  end if;

  select b.property_id
    into v_property_id
  from public.bookings b
  where b.token = p_token
  limit 1;

  if v_property_id is null then
    return null;
  end if;

  select json_build_object(
    'id', p.id,
    'name', p.name,
    'address', p.address,
    'city', p.city,
    'region', p.region,
    'thumbnail_url', p.thumbnail_url,
    'photos', p.photos,
    'wifi_name', p.wifi_name,
    'wifi_password', p.wifi_password,
    'door_code', p.door_code,
    'lock_type', p.lock_type,
    'seam_device_id', p.seam_device_id,
    'check_in_instructions', p.check_in_instructions,
    'checkout_instructions', p.checkout_instructions,
    'house_rules', p.house_rules,
    'cancellation_policy', p.cancellation_policy,
    'brand_color', p.brand_color,
    'logo_url', p.logo_url,
    'welcome_message', p.welcome_message,
    'parking_info', p.parking_info,
    'local_tips', p.local_tips,
    'host_phone', p.host_phone,
    'partner_id', p.partner_id,
    'partner', json_build_object(
      'id', o.id,
      'name', o.name,
      'slug', o.slug,
      'logo_url', o.logo_url,
      'primary_color', o.primary_color,
      'accent_color', o.accent_color,
      'support_email', o.support_email,
      'support_phone', o.support_phone,
      'is_default', o.is_default
    )
  )
    into v_result
  from public.properties p
  join public.partners o on o.id = p.partner_id
  where p.id = v_property_id;

  return v_result;
end;
$$;

-- ── Public partner branding + guidebook (no secrets) ────────────────────────

create or replace function public.get_public_partner(p_slug text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_slug text;
  v_result json;
begin
  v_slug := lower(trim(coalesce(p_slug, '')));
  if v_slug = '' or v_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' then
    return null;
  end if;

  select json_build_object(
           'id', o.id,
           'name', o.name,
           'slug', o.slug,
           'logo_url', o.logo_url,
           'primary_color', o.primary_color,
           'accent_color', o.accent_color,
           'support_email', o.support_email,
           'support_phone', o.support_phone,
           'is_default', o.is_default
         )
    into v_result
  from public.partners o
  where o.slug = v_slug
    and o.active is true
    and o.is_default is not true;

  return v_result;
end;
$$;

comment on function public.get_public_partner(text) is
  'Public branding for a non-default partner slug. Omits custom_domain and staff.';

revoke all on function public.get_public_partner(text) from public;
grant execute on function public.get_public_partner(text) to anon, authenticated, service_role;

create or replace function public.get_public_partner_properties(p_slug text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_partner_id uuid;
  v_result json;
begin
  select o.id into v_partner_id
  from public.partners o
  where o.slug = lower(trim(coalesce(p_slug, '')))
    and o.active is true
    and o.is_default is not true;

  if v_partner_id is null then
    return '[]'::json;
  end if;

  select coalesce(json_agg(json_build_object(
           'id', p.id,
           'name', p.name,
           'address', p.address,
           'city', p.city,
           'region', p.region,
           'thumbnail_url', p.thumbnail_url,
           'photos', p.photos,
           'welcome_message', p.welcome_message,
           'parking_info', p.parking_info,
           'house_rules', p.house_rules,
           'check_in_instructions', p.check_in_instructions,
           'checkout_instructions', p.checkout_instructions,
           'local_tips', p.local_tips,
           'host_phone', p.host_phone
         ) order by p.name), '[]'::json)
    into v_result
  from public.properties p
  where p.partner_id = v_partner_id
    and p.active is true;

  return v_result;
end;
$$;

comment on function public.get_public_partner_properties(text) is
  'Public guidebook cards for a partner slug. Omits wifi_password, door_code, lock ids, and PMS credentials.';

revoke all on function public.get_public_partner_properties(text) from public;
grant execute on function public.get_public_partner_properties(text) to anon, authenticated, service_role;

-- ── portal-uploads: partner logo / property photos ──────────────────────────

drop policy if exists "portal_uploads_partner_insert" on storage.objects;
drop policy if exists "portal_uploads_partner_update" on storage.objects;
drop policy if exists "portal_uploads_partner_delete" on storage.objects;

create policy "portal_uploads_partner_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'portal-uploads'
    and (select public.current_partner_id()) is not null
    and name like ('partners/' || (select public.current_partner_id())::text || '/%')
  );

create policy "portal_uploads_partner_update"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'portal-uploads'
    and (select public.current_partner_id()) is not null
    and name like ('partners/' || (select public.current_partner_id())::text || '/%')
  )
  with check (
    bucket_id = 'portal-uploads'
    and (select public.current_partner_id()) is not null
    and name like ('partners/' || (select public.current_partner_id())::text || '/%')
  );

create policy "portal_uploads_partner_delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'portal-uploads'
    and (select public.current_partner_id()) is not null
    and name like ('partners/' || (select public.current_partner_id())::text || '/%')
  );

commit;

-- ── Post-apply verification (run separately; not part of the transaction) ───
-- 1. Default org exists and every property has partner_id:
--      select id, slug, is_default from partners;
--      select count(*) from properties where partner_id is null;
-- 2. public_properties still returns Bonsai listings only.
-- 3. As anon: GET /rest/v1/partners and /rest/v1/properties fail or return no rows.
-- 4. As partner staff: SELECT properties returns only that org.
-- 5. Guest stay: /portal/guest/?token=... still loads wifi/door through
--      get_guest_stay_property. Public /p/<slug>/ never includes those fields.
