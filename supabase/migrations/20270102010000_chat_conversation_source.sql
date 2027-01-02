-- =============================================================================
-- Bonsai Stays: record whether a website chat started on the public site or the
-- Housekeeping Hub.
--
-- Idempotent. Safe to re-run.
-- DO NOT apply from CI. DO NOT apply to production until this PR is reviewed.
-- Add the file to the repo only; apply later in the SQL editor after review.
-- =============================================================================

begin;

alter table public.chat_conversations
  add column if not exists source text;

alter table public.chat_conversations
  drop constraint if exists chat_conversations_source_check;

alter table public.chat_conversations
  add constraint chat_conversations_source_check
  check (source is null or source in ('website', 'hub'));

comment on column public.chat_conversations.source is
  'Display-only origin of the chat: website or hub. Not used for authentication.';

commit;
