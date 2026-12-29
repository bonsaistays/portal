-- =============================================================================
-- Bonsai Portal: Guesty reservation sync
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Additive and idempotent. Safe to re-run.
-- Apply AFTER this PR is approved. Do not apply from CI against production
-- until that review is complete. This file does not rewrite booking rows.
--
-- What this does
--   1. integration_tokens: caches the Guesty Open API access token (24h).
--      RLS on; no policies for anon/authenticated. service_role only.
--   2. guesty_webhook_events: Svix message-id dedupe for reservation webhooks.
--   3. bookings.manual_override_fields: admin-edited columns the sync must skip.
--   4. bookings.channel: Guesty/OTA channel, kept separate from source.
--   5. bookings.admin_sync_note: admin-visible flags (e.g. cancelled stay with
--      a Seam code that was left in place).
--   6. Partial unique index on bookings.guesty_reservation_id WHERE NOT NULL.
-- =============================================================================

begin;

-- ── Token cache ─────────────────────────────────────────────────────────────

create table if not exists public.integration_tokens (
  provider              text primary key,
  access_token          text not null,
  expires_at            timestamptz not null,
  tokens_issued_on      date,
  tokens_issued_count   integer not null default 0,
  updated_at            timestamptz not null default now()
);

comment on table public.integration_tokens is
  'Service-role cache for third-party OAuth tokens. Not readable by anon or authenticated.';

alter table public.integration_tokens enable row level security;

revoke all on table public.integration_tokens from anon;
revoke all on table public.integration_tokens from public;
revoke all on table public.integration_tokens from authenticated;
grant all on table public.integration_tokens to service_role;

-- ── Webhook dedupe ──────────────────────────────────────────────────────────

create table if not exists public.guesty_webhook_events (
  svix_id       text primary key,
  event_type    text,
  received_at   timestamptz not null default now()
);

comment on table public.guesty_webhook_events is
  'Processed Guesty Svix message ids. Service role only.';

alter table public.guesty_webhook_events enable row level security;

revoke all on table public.guesty_webhook_events from anon;
revoke all on table public.guesty_webhook_events from public;
revoke all on table public.guesty_webhook_events from authenticated;
grant all on table public.guesty_webhook_events to service_role;

-- ── Booking columns ─────────────────────────────────────────────────────────

alter table public.bookings
  add column if not exists manual_override_fields text[] not null default '{}';

alter table public.bookings
  add column if not exists channel text;

alter table public.bookings
  add column if not exists admin_sync_note text;

comment on column public.bookings.manual_override_fields is
  'Column names last saved from the admin booking edit form. Guesty sync skips these.';

comment on column public.bookings.channel is
  'OTA or Guesty channel (airbnb, bookingCom, direct). Distinct from source (ical vs guesty).';

comment on column public.bookings.admin_sync_note is
  'Admin-only sync flag, e.g. cancelled reservation whose Seam code was left in place.';

create unique index if not exists bookings_guesty_reservation_id_uidx
  on public.bookings (guesty_reservation_id)
  where guesty_reservation_id is not null;

commit;
