-- Bonsai Stays — remembers which unanswered guest messages we've already emailed about,
-- so the 10-minute checker sends one alert per message instead of repeating.
-- Run once in the Portal Supabase project (zmbhpebiiyqdfqznruwz): SQL Editor -> New query -> paste -> Run.
-- Safe to re-run. No public policies: only the Netlify function (service role) can use it.

create table if not exists public.message_alerts (
  booking_id  text primary key,
  message_id  text not null,
  alerted_at  timestamptz not null default now()
);

alter table public.message_alerts enable row level security;
