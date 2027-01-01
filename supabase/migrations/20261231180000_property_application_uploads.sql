-- =============================================================================
-- Owner application drafts, private photo bucket, and submission log
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Additive and idempotent. Review, then apply AFTER this PR is approved.
-- Do not apply from CI against production until that review is complete.
--
-- What this does
--   1. Private storage bucket listing-uploads for application photos.
--   2. Drafts and a submission log written only by the service role.
--   3. Anon cannot read drafts, submissions, or listing-uploads objects.
--   4. Existing property_applications stays in place for historical rows.
--      New public inserts are revoked so the wizard must go through the function.
-- =============================================================================

begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'listing-uploads',
  'listing-uploads',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "listing_uploads_no_public_read" on storage.objects;
drop policy if exists "listing_uploads_admin_read" on storage.objects;

create policy "listing_uploads_admin_read"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'listing-uploads'
    and (select public.is_admin())
  );

create table if not exists public.property_application_drafts (
  id text primary key,
  owner_email text,
  answers jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.property_application_submissions (
  id uuid primary key default gen_random_uuid(),
  draft_id text,
  owner_email text,
  answers jsonb not null default '{}'::jsonb,
  photo_paths text[] not null default '{}',
  status text not null default 'pending',
  hub_application_id text,
  hub_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.property_application_drafts enable row level security;
alter table public.property_application_submissions enable row level security;

revoke all on table public.property_application_drafts from anon, authenticated, public;
revoke all on table public.property_application_submissions from anon, authenticated, public;
grant all on table public.property_application_drafts to service_role;
grant all on table public.property_application_submissions to service_role;
grant select on table public.property_application_drafts to authenticated;
grant select on table public.property_application_submissions to authenticated;

drop policy if exists "admin_read_property_application_drafts" on public.property_application_drafts;
drop policy if exists "admin_read_property_application_submissions" on public.property_application_submissions;

create policy "admin_read_property_application_drafts"
  on public.property_application_drafts
  for select
  to authenticated
  using ((select public.is_admin()));

create policy "admin_read_property_application_submissions"
  on public.property_application_submissions
  for select
  to authenticated
  using ((select public.is_admin()));

-- New applications go through the Netlify function, not a public table insert.
revoke insert on table public.property_applications from anon;
drop policy if exists "anon_insert_property_applications" on public.property_applications;

commit;
