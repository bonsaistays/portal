-- =============================================================================
-- Bonsai Portal security lockdown
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Idempotent. Safe to re-run. Review, then apply once in the SQL editor
-- (or `supabase db push`) AFTER this PR is approved. Do not apply from CI
-- against production until that review is complete.
--
-- What this does
--   1. Public listings read a safe view (`public_properties`) of active rows.
--      anon cannot SELECT `properties`, so wifi_password, door_code, PMS
--      secrets, and inactive rows stay off the public API.
--   2. Full `properties` access requires app_metadata.role = 'admin'.
--      Owners can SELECT only properties linked in `property_owners`.
--   3. `property_applications` management is admin-only; public INSERT stays.
--   4. `portal-uploads` stays publicly readable (listing images use public
--      URLs). INSERT / UPDATE / DELETE require admin.
--   5. Guests still receive stay secrets through a token-gated RPC.
--
-- Admin check uses auth.jwt() app_metadata, which users cannot edit.
-- user_metadata is intentionally unused.
-- =============================================================================

begin;

-- ── Helpers ─────────────────────────────────────────────────────────────────

create or replace function public.is_admin()
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(
    (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin',
    false
  );
$$;

comment on function public.is_admin() is
  'True when the caller JWT has app_metadata.role = admin. user_metadata is ignored.';

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated, service_role;

create or replace function public.is_property_owner(p_property_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select exists (
    select 1
    from public.property_owners po
    where po.property_id = p_property_id
      and po.user_id = (select auth.uid())
  );
$$;

comment on function public.is_property_owner(uuid) is
  'True when auth.uid() is linked to the property in property_owners.';

revoke all on function public.is_property_owner(uuid) from public;
grant execute on function public.is_property_owner(uuid) to authenticated, service_role;

-- ── Public listing view ─────────────────────────────────────────────────────
-- security_invoker = false: the view owner reads properties, then the view
-- itself exposes only listing columns for active rows. anon has no SELECT on
-- the base table, so this is the only public read path.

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
where p.active is true;

comment on view public.public_properties is
  'Public listing surface. Active properties only. Omits wifi_password, door_code, lock/device ids, host contact, stay instructions, and PMS credentials.';

revoke all on public.public_properties from public, anon, authenticated;
grant select on public.public_properties to anon, authenticated, service_role;

-- ── properties grants + RLS ─────────────────────────────────────────────────

alter table public.properties enable row level security;

revoke all on table public.properties from anon;
grant select, insert, update, delete on table public.properties to authenticated;
grant all on table public.properties to service_role;

drop policy if exists "anon_read_properties" on public.properties;
drop policy if exists "admin_all_properties" on public.properties;
drop policy if exists "owners_read_linked_properties" on public.properties;
drop policy if exists "admin_select_properties" on public.properties;
drop policy if exists "admin_insert_properties" on public.properties;
drop policy if exists "admin_update_properties" on public.properties;
drop policy if exists "admin_delete_properties" on public.properties;

create policy "admin_select_properties"
  on public.properties
  for select
  to authenticated
  using ((select public.is_admin()));

create policy "admin_insert_properties"
  on public.properties
  for insert
  to authenticated
  with check ((select public.is_admin()));

create policy "admin_update_properties"
  on public.properties
  for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "admin_delete_properties"
  on public.properties
  for delete
  to authenticated
  using ((select public.is_admin()));

create policy "owners_read_linked_properties"
  on public.properties
  for select
  to authenticated
  using ((select public.is_property_owner(id)));

-- ── property_owners ─────────────────────────────────────────────────────────

alter table public.property_owners enable row level security;

drop policy if exists "owner_self" on public.property_owners;
drop policy if exists "owners_read_own_links" on public.property_owners;
drop policy if exists "admin_all_property_owners" on public.property_owners;
-- Keep the existing service-role policy name used by owner-api / calendar-api.

create policy "owners_read_own_links"
  on public.property_owners
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "admin_all_property_owners"
  on public.property_owners
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ── property_applications ───────────────────────────────────────────────────
-- Public listing form still inserts. Only admins can read or change rows.

alter table public.property_applications enable row level security;

revoke all on table public.property_applications from anon;
grant insert on table public.property_applications to anon;
grant select, insert, update, delete on table public.property_applications to authenticated;
grant all on table public.property_applications to service_role;

drop policy if exists "admins can manage applications" on public.property_applications;
drop policy if exists "public can submit applications" on public.property_applications;
drop policy if exists "admin_all_property_applications" on public.property_applications;
drop policy if exists "anon_insert_property_applications" on public.property_applications;

create policy "anon_insert_property_applications"
  on public.property_applications
  for insert
  to anon
  with check (true);

create policy "admin_all_property_applications"
  on public.property_applications
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ── Guest stay secrets (token-gated) ────────────────────────────────────────
-- SECURITY DEFINER is required: anon has no SELECT on properties, and stay
-- pages must still show wifi / door details for a valid booking token.
-- The function returns a row only when the token matches a booking.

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
    'logo_url', p.logo_url
  )
    into v_result
  from public.properties p
  where p.id = v_property_id;

  return v_result;
end;
$$;

comment on function public.get_guest_stay_property(text) is
  'Returns stay details for a booking token. Does not list properties and does not accept a property id.';

revoke all on function public.get_guest_stay_property(text) from public;
grant execute on function public.get_guest_stay_property(text) to anon, authenticated, service_role;

-- ── portal-uploads storage ──────────────────────────────────────────────────
-- Public SELECT stays: listing/admin pages serve images with getPublicUrl()
-- from a public bucket. Writes are admin-only. Upsert needs INSERT+SELECT+UPDATE.

drop policy if exists "Public can read files" on storage.objects;
drop policy if exists "Authenticated users can upload files" on storage.objects;
drop policy if exists "Authenticated users can update files" on storage.objects;
drop policy if exists "Authenticated users can delete files" on storage.objects;
drop policy if exists "portal_uploads_public_read" on storage.objects;
drop policy if exists "portal_uploads_admin_insert" on storage.objects;
drop policy if exists "portal_uploads_admin_update" on storage.objects;
drop policy if exists "portal_uploads_admin_delete" on storage.objects;

create policy "portal_uploads_public_read"
  on storage.objects
  for select
  to public
  using (bucket_id = 'portal-uploads');

create policy "portal_uploads_admin_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'portal-uploads'
    and (select public.is_admin())
  );

create policy "portal_uploads_admin_update"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'portal-uploads'
    and (select public.is_admin())
  )
  with check (
    bucket_id = 'portal-uploads'
    and (select public.is_admin())
  );

create policy "portal_uploads_admin_delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'portal-uploads'
    and (select public.is_admin())
  );

commit;

-- ── Post-apply verification (run separately; not part of the transaction) ───
-- 1. View columns must exclude secrets:
--      select column_name from information_schema.columns
--      where table_schema = 'public' and table_name = 'public_properties'
--      order by ordinal_position;
-- 2. Policies:
--      select tablename, policyname, roles, cmd, qual, with_check
--      from pg_policies
--      where tablename in ('properties','property_owners','property_applications')
--         or (schemaname = 'storage' and tablename = 'objects')
--      order by 1, 2;
-- 3. As anon (public site): public_properties returns active listing rows;
--      GET /rest/v1/properties must fail or return no rows / permission error.
-- 4. As a signed-in non-admin: SELECT on properties returns only owned rows
--      (currently none); storage upload to portal-uploads is denied.
-- 5. As the admin user: properties SELECT includes wifi_password; storage
--      upsert still works. Sign out and back in if the JWT predates the claim.
-- 6. Guest stay: /.netlify is unchanged; portal/guest/?token=... still loads
--      wifi and door details through get_guest_stay_property.
