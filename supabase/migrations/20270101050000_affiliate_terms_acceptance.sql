-- Affiliate terms acceptance.
-- Apply after this PR is approved. Do not apply from this preview branch
-- against production until that review is complete.
--
-- Safe if 20261231190000_affiliate_program.sql already created the columns.

alter table public.affiliates
  add column if not exists terms_accepted_at timestamptz,
  add column if not exists terms_version text;
