-- =============================================================================
-- Bonsai Portal: bookings security lockdown
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Idempotent. Safe to re-run.
--
-- DEPLOY ORDER: apply this migration to bonsai-portal FIRST, then merge the PR
-- so Netlify deploys the frontend that calls the new RPCs. The new frontend
-- calls RPCs that only exist after this migration runs.
--
-- What this does
--   1. Removes the open anon policies on bookings (anon_read_booking,
--      anon_update_booking) and the unused public inquiry INSERT policy.
--      anon loses all direct table privileges on bookings.
--   2. Replaces admin_all_bookings (which allowed ANY signed-in user, including
--      Bon Voyage members, full access) with admin-only access based on
--      app_metadata.role = 'admin' via public.is_admin().
--   3. Linked property owners can SELECT bookings for their own properties
--      (property_owners), matching the properties lockdown.
--   4. Adds token-scoped SECURITY DEFINER RPCs for the guest stay portal, a
--      dates-only availability RPC for the public booking page, and
--      member-scoped RPCs so the Bon Voyage app keeps working for signed-in
--      members without exposing other guests' bookings.
--
-- service_role (Netlify functions) bypasses RLS and is unaffected.
-- =============================================================================

begin;

-- ── bookings grants + RLS ───────────────────────────────────────────────────

alter table public.bookings enable row level security;

revoke all on table public.bookings from anon;
revoke all on table public.bookings from public;
grant select, insert, update, delete on table public.bookings to authenticated;
grant all on table public.bookings to service_role;

drop policy if exists "anon_read_booking" on public.bookings;
drop policy if exists "anon_update_booking" on public.bookings;
drop policy if exists "Allow public booking inquiries" on public.bookings;
drop policy if exists "admin_all_bookings" on public.bookings;
drop policy if exists "admin_select_bookings" on public.bookings;
drop policy if exists "admin_insert_bookings" on public.bookings;
drop policy if exists "admin_update_bookings" on public.bookings;
drop policy if exists "admin_delete_bookings" on public.bookings;
drop policy if exists "owners_read_linked_bookings" on public.bookings;

create policy "admin_select_bookings"
  on public.bookings
  for select
  to authenticated
  using ((select public.is_admin()));

create policy "admin_insert_bookings"
  on public.bookings
  for insert
  to authenticated
  with check ((select public.is_admin()));

create policy "admin_update_bookings"
  on public.bookings
  for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "admin_delete_bookings"
  on public.bookings
  for delete
  to authenticated
  using ((select public.is_admin()));

create policy "owners_read_linked_bookings"
  on public.bookings
  for select
  to authenticated
  using (property_id is not null and (select public.is_property_owner(property_id)));

-- ── Helper: guest-facing projection of one booking ──────────────────────────
-- Internal only (not granted to anon/authenticated). Omits pricing, tokens of
-- other rows, lock provider ids, PMS ids, member ids and payment fields.

create or replace function public.guest_booking_json(b public.bookings)
returns json
language sql
immutable
set search_path = public
as $$
  select json_build_object(
    'id', b.id,
    'property_id', b.property_id,
    'guest_name', b.guest_name,
    'guest_email', b.guest_email,
    'guest_phone', b.guest_phone,
    'check_in', b.check_in,
    'check_out', b.check_out,
    'num_guests', b.num_guests,
    'arrival_time', b.arrival_time,
    'special_requests', b.special_requests,
    'door_code', b.door_code,
    'pre_arrival_complete', b.pre_arrival_complete,
    'status', b.status
  );
$$;

revoke all on function public.guest_booking_json(public.bookings) from public, anon, authenticated;

-- ── Guest stay portal: read one booking by its stay token ───────────────────

create or replace function public.get_guest_booking_by_token(p_token text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_result json;
begin
  if p_token is null or length(trim(p_token)) < 16 then
    return null;
  end if;

  select public.guest_booking_json(b)
    into v_result
  from public.bookings b
  where b.token = trim(p_token)
  limit 1;

  return v_result;
end;
$$;

comment on function public.get_guest_booking_by_token(text) is
  'Returns the guest-facing fields of the single booking matching a stay token. Cannot list bookings.';

revoke all on function public.get_guest_booking_by_token(text) from public;
grant execute on function public.get_guest_booking_by_token(text) to anon, authenticated, service_role;

-- ── Guest stay portal: passport stamps (stays for the same guest email) ─────
-- Replaces the old anon query that filtered bookings by guest_email directly.
-- Returns only id, check_in, status, property_id. Never returns the email.

create or replace function public.get_guest_stay_stamps_by_token(p_token text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_email text;
  v_result json;
begin
  if p_token is null or length(trim(p_token)) < 16 then
    return '[]'::json;
  end if;

  select nullif(lower(trim(b.guest_email)), '')
    into v_email
  from public.bookings b
  where b.token = trim(p_token)
  limit 1;

  if v_email is null then
    return '[]'::json;
  end if;

  select coalesce(json_agg(json_build_object(
           'id', s.id,
           'check_in', s.check_in,
           'status', s.status,
           'property_id', s.property_id
         ) order by s.check_in), '[]'::json)
    into v_result
  from public.bookings s
  where lower(trim(s.guest_email)) = v_email;

  return v_result;
end;
$$;

comment on function public.get_guest_stay_stamps_by_token(text) is
  'Returns id/check_in/status/property_id for stays sharing the guest email of the booking matching the token.';

revoke all on function public.get_guest_stay_stamps_by_token(text) from public;
grant execute on function public.get_guest_stay_stamps_by_token(text) to anon, authenticated, service_role;

-- ── Guest stay portal: pre-arrival form submit by token ─────────────────────
-- Only the allowlisted pre-arrival columns can change. Status, pricing, door
-- codes, tokens, dates and property are never touched.

create or replace function public.update_guest_booking_by_token(
  p_token text,
  p_guest_name text,
  p_guest_email text,
  p_guest_phone text,
  p_num_guests text,
  p_arrival_time text,
  p_special_requests text,
  p_signature text
)
returns json
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_row public.bookings;
begin
  if p_token is null or length(trim(p_token)) < 16 then
    return null;
  end if;

  if p_signature is not null and length(p_signature) > 2000000 then
    raise exception 'Signature is too large';
  end if;

  update public.bookings b
     set guest_name           = left(coalesce(nullif(trim(p_guest_name), ''), b.guest_name), 200),
         guest_email          = left(coalesce(nullif(trim(p_guest_email), ''), b.guest_email), 320),
         guest_phone          = left(coalesce(trim(p_guest_phone), b.guest_phone), 50),
         num_guests           = left(coalesce(nullif(trim(p_num_guests), ''), b.num_guests), 20),
         arrival_time         = left(coalesce(trim(p_arrival_time), b.arrival_time), 50),
         special_requests     = left(coalesce(trim(p_special_requests), b.special_requests), 5000),
         signature            = coalesce(p_signature, b.signature),
         pre_arrival_complete = true
   where b.token = trim(p_token)
     and coalesce(b.status, '') <> 'cancelled'
  returning b.* into v_row;

  if v_row.id is null then
    return null;
  end if;

  return public.guest_booking_json(v_row);
end;
$$;

comment on function public.update_guest_booking_by_token(text, text, text, text, text, text, text, text) is
  'Pre-arrival form: updates only guest_name, guest_email, guest_phone, num_guests, arrival_time, special_requests, signature and pre_arrival_complete on the booking matching the token.';

revoke all on function public.update_guest_booking_by_token(text, text, text, text, text, text, text, text) from public;
grant execute on function public.update_guest_booking_by_token(text, text, text, text, text, text, text, text) to anon, authenticated, service_role;

-- ── Public booking page: booked date ranges (dates only) ────────────────────
-- Replaces the anon SELECT of check_in/check_out on guests/book.html.
-- Same filter as before: every booking except cancelled.

create or replace function public.get_property_booked_ranges(p_property_id uuid)
returns table (check_in timestamptz, check_out timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select b.check_in, b.check_out
  from public.bookings b
  where p_property_id is not null
    and b.property_id = p_property_id
    and coalesce(b.status, '') <> 'cancelled'
    and b.check_out >= (current_date - interval '1 day')
  order by b.check_in;
$$;

comment on function public.get_property_booked_ranges(uuid) is
  'Returns only check_in/check_out for non-cancelled bookings of one property, for the public availability calendar.';

revoke all on function public.get_property_booked_ranges(uuid) from public;
grant execute on function public.get_property_booked_ranges(uuid) to anon, authenticated, service_role;

-- ── Bon Voyage app (signed-in members) ──────────────────────────────────────
-- Members are authenticated users without the admin role. These RPCs scope
-- results to the caller's own member record (members.user_id = auth.uid()).

-- Current / upcoming stay for the signed-in member (same filters as the app used).
create or replace function public.get_member_stay()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_member_id uuid;
  v_email text;
  v_result json;
begin
  if (select auth.uid()) is null then
    return null;
  end if;

  select m.id, nullif(lower(trim(m.email)), '')
    into v_member_id, v_email
  from public.members m
  where m.user_id = (select auth.uid())
  order by m.created_at
  limit 1;

  if v_member_id is null then
    return null;
  end if;

  select json_build_object(
           'id', b.id,
           'property_id', b.property_id,
           'token', b.token,
           'check_in', b.check_in,
           'check_out', b.check_out,
           'door_code', b.door_code,
           'status', b.status
         )
    into v_result
  from public.bookings b
  where (
          (v_email is not null and lower(trim(b.guest_email)) = v_email)
          or b.member_id = v_member_id
          or (jsonb_typeof(b.guest_member_ids) = 'array' and b.guest_member_ids ? v_member_id::text)
        )
    and b.status in ('upcoming', 'active', 'confirmed')
    and b.check_out >= now()
  order by b.check_in
  limit 1;

  return v_result;
end;
$$;

comment on function public.get_member_stay() is
  'Returns the signed-in member''s next upcoming/active stay (matched by member email, member_id, or guest_member_ids).';

revoke all on function public.get_member_stay() from public, anon;
grant execute on function public.get_member_stay() to authenticated, service_role;

-- Upcoming bookings the member can attach to an invite code.
create or replace function public.get_member_invite_bookings()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_member_id uuid;
  v_email text;
  v_result json;
begin
  if (select auth.uid()) is null then
    return '[]'::json;
  end if;

  select m.id, nullif(lower(trim(m.email)), '')
    into v_member_id, v_email
  from public.members m
  where m.user_id = (select auth.uid())
  order by m.created_at
  limit 1;

  if v_member_id is null then
    return '[]'::json;
  end if;

  select coalesce(json_agg(json_build_object(
           'id', s.id,
           'property_id', s.property_id,
           'check_in', s.check_in,
           'check_out', s.check_out
         ) order by s.check_in), '[]'::json)
    into v_result
  from (
    select b.id, b.property_id, b.check_in, b.check_out
    from public.bookings b
    where (
            (v_email is not null and lower(trim(b.guest_email)) = v_email)
            or b.member_id = v_member_id
            or (jsonb_typeof(b.guest_member_ids) = 'array' and b.guest_member_ids ? v_member_id::text)
          )
      and b.check_out >= now()
    order by b.check_in
    limit 10
  ) s;

  return v_result;
end;
$$;

comment on function public.get_member_invite_bookings() is
  'Returns id/property_id/check_in/check_out for the signed-in member''s upcoming bookings (invite "attach booking" dropdown).';

revoke all on function public.get_member_invite_bookings() from public, anon;
grant execute on function public.get_member_invite_bookings() to authenticated, service_role;

-- Invite sign-up: add the new member to the booking attached to the invite code
-- they redeemed. Only works if the caller redeemed an invite tied to that booking.
create or replace function public.attach_member_to_invited_booking(p_booking_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_member_id uuid;
begin
  if (select auth.uid()) is null or p_booking_id is null then
    return false;
  end if;

  select m.id
    into v_member_id
  from public.members m
  where m.user_id = (select auth.uid())
  order by m.created_at
  limit 1;

  if v_member_id is null then
    return false;
  end if;

  if not exists (
    select 1
    from public.invite_codes ic
    where ic.booking_id = p_booking_id
      and ic.redeemed_by = v_member_id
  ) then
    return false;
  end if;

  update public.bookings b
     set guest_member_ids = case
           when jsonb_typeof(b.guest_member_ids) = 'array' then b.guest_member_ids
           else '[]'::jsonb
         end || to_jsonb(v_member_id::text)
   where b.id = p_booking_id
     and not (
       jsonb_typeof(b.guest_member_ids) = 'array'
       and b.guest_member_ids ? v_member_id::text
     );

  return exists (select 1 from public.bookings b where b.id = p_booking_id);
end;
$$;

comment on function public.attach_member_to_invited_booking(uuid) is
  'Adds the signed-in member to guest_member_ids of a booking, only if that member redeemed an invite code attached to the booking.';

revoke all on function public.attach_member_to_invited_booking(uuid) from public, anon;
grant execute on function public.attach_member_to_invited_booking(uuid) to authenticated, service_role;

commit;

-- ── Post-apply verification (run separately) ───────────────────────────────
-- 1. Policies on bookings: expect admin_* (is_admin) and owners_read_linked_bookings only.
--      select policyname, roles, cmd, qual, with_check from pg_policies
--      where schemaname = 'public' and tablename = 'bookings' order by policyname;
-- 2. anon has no table privileges on bookings:
--      select grantee, privilege_type from information_schema.role_table_grants
--      where table_schema = 'public' and table_name = 'bookings' order by 1, 2;
-- 3. As anon: GET /rest/v1/bookings?select=id must fail with permission denied;
--      PATCH /rest/v1/bookings must fail.
-- 4. As anon: POST /rest/v1/rpc/get_guest_booking_by_token with a valid stay token
--      returns that booking; with a bogus token returns null.
-- 5. As a signed-in member (non-admin): GET /rest/v1/bookings returns no rows;
--      rpc/get_member_stay returns only their own stay.
-- 6. As admin: dashboard, booking detail and inbox still load bookings.
