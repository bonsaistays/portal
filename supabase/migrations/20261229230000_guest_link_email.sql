-- Additive. Safe to re-run.
-- Tracks whether the guest experience link email was already sent.

alter table public.bookings
  add column if not exists guest_link_email_sent_at timestamptz;

comment on column public.bookings.guest_link_email_sent_at is
  'When the guest experience link email was sent. Null means it has not been sent.';
