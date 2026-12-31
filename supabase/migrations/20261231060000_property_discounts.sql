-- =============================================================================
-- Bonsai Portal: property and date-range discounts
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Additive and idempotent. Safe to re-run.
-- Apply AFTER this PR is approved. Do not apply from CI against production
-- until that review is complete.
--
-- What this does
--   1. properties.discount_type / discount_value: default nightly discount.
--      type is 'percent' or 'flat' (dollars per night).
--   2. property_discount_ranges: date-range discounts that override the
--      property default for those nights.
--   3. RLS: admin write/read only. service_role retains full access.
--      public_properties is unchanged and does not expose discount columns.
-- =============================================================================

begin;

alter table public.properties
  add column if not exists discount_type text;

alter table public.properties
  add column if not exists discount_value numeric;

comment on column public.properties.discount_type is
  'Default nightly discount type: percent or flat. Null means no property discount.';

comment on column public.properties.discount_value is
  'Default nightly discount amount. Percent points or flat dollars per night.';

create table if not exists public.property_discount_ranges (
  id              uuid primary key default gen_random_uuid(),
  property_id     uuid not null references public.properties(id) on delete cascade,
  start_date      date not null,
  end_date        date not null,
  discount_type   text not null,
  discount_value  numeric not null,
  label           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint property_discount_ranges_dates_chk check (end_date >= start_date),
  constraint property_discount_ranges_type_chk check (discount_type in ('percent', 'flat')),
  constraint property_discount_ranges_value_chk check (discount_value >= 0)
);

create index if not exists property_discount_ranges_property_dates_idx
  on public.property_discount_ranges (property_id, start_date, end_date);

comment on table public.property_discount_ranges is
  'Admin date-range discounts. A matching range overrides the property default discount for those nights.';

alter table public.property_discount_ranges enable row level security;

revoke all on table public.property_discount_ranges from anon;
revoke all on table public.property_discount_ranges from public;
grant select, insert, update, delete on table public.property_discount_ranges to authenticated;
grant all on table public.property_discount_ranges to service_role;

drop policy if exists "admin_all_property_discount_ranges" on public.property_discount_ranges;

create policy "admin_all_property_discount_ranges"
  on public.property_discount_ranges
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

commit;
