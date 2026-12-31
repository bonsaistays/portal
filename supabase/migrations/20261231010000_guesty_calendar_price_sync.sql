-- =============================================================================
-- Bonsai Portal: Guesty nightly price sync
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Additive and idempotent. Safe to re-run.
-- Apply AFTER this PR is approved. Do not apply from CI against production
-- until that review is complete.
--
-- What this does
--   1. property_calendar_overrides.source distinguishes Guesty-synced nights
--      ('guesty') from manual portal edits ('manual' or null).
--   2. properties.guesty_listing_id already exists and is reused. This
--      statement is a no-op when the column is present.
-- =============================================================================

begin;

alter table public.properties
  add column if not exists guesty_listing_id text;

alter table public.property_calendar_overrides
  add column if not exists source text;

comment on column public.property_calendar_overrides.source is
  'Price origin for this date: guesty when synced from Guesty calendar, manual when edited in the portal. Null on older rows.';

comment on column public.properties.guesty_listing_id is
  'Guesty listing id used by reservation sync and nightly price sync.';

commit;
