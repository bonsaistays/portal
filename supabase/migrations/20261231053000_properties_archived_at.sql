-- =============================================================================
-- Bonsai Portal: reversible property archive
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Additive and idempotent. Safe to re-run.
-- Apply AFTER this PR is approved. Do not apply from CI against production
-- until that review is complete. This file does not delete property rows.
--
-- What this does
--   1. properties.archived_at: nullable timestamptz. Null means the property
--      is not archived. Archive sets archived_at = now() and active = false.
--   2. public_properties: still the public listing surface, now also excluding
--      archived rows even if active is later set true without unarchiving.
-- =============================================================================

begin;

alter table public.properties
  add column if not exists archived_at timestamptz;

comment on column public.properties.archived_at is
  'When set, the property is archived: hidden from the admin grid by default and excluded from public listings. Unarchive clears this and leaves active false.';

create index if not exists properties_archived_at_idx
  on public.properties (archived_at)
  where archived_at is not null;

-- Recreate is unnecessary: column list is unchanged. CREATE OR REPLACE keeps
-- grants. WHERE now requires both listed (active) and not archived.
create or replace view public.public_properties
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
  and p.archived_at is null;

comment on view public.public_properties is
  'Public listing surface. Active, non-archived properties only. Omits wifi_password, door_code, lock/device ids, host contact, stay instructions, and PMS credentials.';

revoke all on public.public_properties from public, anon, authenticated;
grant select on public.public_properties to anon, authenticated, service_role;

commit;
