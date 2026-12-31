-- =============================================================================
-- Bonsai Portal: push paid direct bookings into Guesty
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Additive and idempotent. Safe to re-run.
-- Apply AFTER this PR is approved. Do not apply from CI against production
-- until that review is complete. This file does not rewrite booking rows.
--
-- What this does
--   1. amount_paid_cents / stripe ids: the CAD amount the guest paid, used when
--      pushing financials and recording the external Stripe payment in Guesty.
--   2. guesty_push_* : idempotent push status, error, attempts, and backoff.
-- =============================================================================

begin;

alter table public.bookings
  add column if not exists amount_paid_cents integer;

alter table public.bookings
  add column if not exists stripe_checkout_session_id text;

alter table public.bookings
  add column if not exists stripe_payment_intent_id text;

alter table public.bookings
  add column if not exists guesty_push_status text;

alter table public.bookings
  add column if not exists guesty_push_error text;

alter table public.bookings
  add column if not exists guesty_push_attempts integer not null default 0;

alter table public.bookings
  add column if not exists guesty_push_next_retry_at timestamptz;

alter table public.bookings
  add column if not exists guesty_push_alerted_at timestamptz;

alter table public.bookings
  add column if not exists guesty_pushed_at timestamptz;

comment on column public.bookings.amount_paid_cents is
  'CAD cents collected on Stripe Checkout for this direct booking. Used as the Guesty accommodation/payment total.';

comment on column public.bookings.stripe_checkout_session_id is
  'Stripe Checkout Session id for the paid direct booking.';

comment on column public.bookings.stripe_payment_intent_id is
  'Stripe PaymentIntent id for the paid direct booking.';

comment on column public.bookings.guesty_push_status is
  'Guesty reservation push: pending, in_progress, pushed, failed, skipped, or alerted.';

comment on column public.bookings.guesty_push_error is
  'Last Guesty push error. Never stores tokens or guest payment details.';

comment on column public.bookings.guesty_push_attempts is
  'How many times the Guesty reservation push has been attempted.';

comment on column public.bookings.guesty_push_next_retry_at is
  'Earliest time the scheduled retry job may attempt the Guesty push again.';

comment on column public.bookings.guesty_push_alerted_at is
  'When admins were emailed that the Guesty push was still failing.';

comment on column public.bookings.guesty_pushed_at is
  'When the confirmed Guesty reservation was saved on this booking.';

create index if not exists bookings_guesty_push_retry_idx
  on public.bookings (guesty_push_status, guesty_push_next_retry_at)
  where guesty_push_status in ('pending', 'failed', 'in_progress');

commit;
