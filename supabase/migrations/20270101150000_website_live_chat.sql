-- =============================================================================
-- Bonsai Stays: in-house website live chat
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Idempotent. Safe to re-run.
-- DO NOT apply from CI. DO NOT apply to production until this PR is reviewed.
-- Add the files to the repo only; apply later in the SQL editor after review.
--
-- Design
--   Website visitor chat is separate from booking `messages`. Booking chat stays
--   on public.messages (app-chat-<booking> / admin-chat-<booking>).
--   Visitors never talk to these tables with the anon key. Netlify functions
--   use the service role. RLS is on, anon has no grants, and there is no anon
--   SELECT policy.
-- =============================================================================

begin;

create extension if not exists "pgcrypto";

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

create table if not exists public.chat_conversations (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null,
  visitor_token_hash  text not null,
  visitor_name        text not null,
  visitor_email       text not null,
  status              text not null default 'open'
                      check (status in ('open', 'closed')),
  needs_human         boolean not null default false,
  staff_replied       boolean not null default false,
  last_alerted_at     timestamptz,
  last_message_at     timestamptz,
  last_preview        text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint chat_conversations_code_format check (code ~ '^[A-Z0-9]{4}$'),
  constraint chat_conversations_name_len check (char_length(visitor_name) between 1 and 80),
  constraint chat_conversations_email_len check (char_length(visitor_email) between 3 and 160)
);

create unique index if not exists chat_conversations_code_uidx
  on public.chat_conversations (code);

create unique index if not exists chat_conversations_token_hash_uidx
  on public.chat_conversations (visitor_token_hash);

create index if not exists chat_conversations_inbox_idx
  on public.chat_conversations (status, last_message_at desc nulls last);

create index if not exists chat_conversations_alert_idx
  on public.chat_conversations (needs_human, status, last_alerted_at desc nulls last);

create table if not exists public.chat_messages (
  id                  uuid primary key default gen_random_uuid(),
  conversation_id     uuid not null references public.chat_conversations(id) on delete cascade,
  sender              text not null
                      check (sender in ('visitor', 'staff', 'bot', 'system')),
  staff_name          text,
  content             text not null,
  created_at          timestamptz not null default now(),
  constraint chat_messages_content_len check (char_length(content) between 1 and 1000)
);

create index if not exists chat_messages_thread_idx
  on public.chat_messages (conversation_id, created_at);

create table if not exists public.chat_rate_limits (
  key                 text primary key,
  window_start        timestamptz not null default now(),
  count               integer not null default 0
);

alter table public.chat_conversations enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_rate_limits enable row level security;

revoke all on table public.chat_conversations from public, anon, authenticated;
revoke all on table public.chat_messages from public, anon, authenticated;
revoke all on table public.chat_rate_limits from public, anon, authenticated;

grant all on table public.chat_conversations to service_role;
grant all on table public.chat_messages to service_role;
grant all on table public.chat_rate_limits to service_role;

-- Admins may read through the authenticated portal session if needed.
-- Writes still go through Netlify functions so staff_replied / SMS stay consistent.
grant select on table public.chat_conversations to authenticated;
grant select on table public.chat_messages to authenticated;

drop policy if exists "admin_select_chat_conversations" on public.chat_conversations;
drop policy if exists "admin_select_chat_messages" on public.chat_messages;

create policy "admin_select_chat_conversations"
  on public.chat_conversations
  for select
  to authenticated
  using ((select public.is_admin()));

create policy "admin_select_chat_messages"
  on public.chat_messages
  for select
  to authenticated
  using ((select public.is_admin()));

comment on table public.chat_conversations is
  'Website visitor chat threads. Token is stored hashed. Visitors access only through Netlify functions.';
comment on table public.chat_messages is
  'Messages for website visitor chat. Separate from booking public.messages.';
comment on column public.chat_conversations.visitor_token_hash is
  'SHA-256 hex of the random visitor token. The raw token is never stored.';
comment on column public.chat_conversations.code is
  'Short human code such as C7K2, used in staff SMS replies.';
comment on column public.chat_conversations.needs_human is
  'True when a person should take over from the bot.';

commit;
