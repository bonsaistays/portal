-- =============================================================================
-- Bonsai Portal: members, messages, purchases, invite_codes lockdown
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Idempotent. Safe to re-run. DO NOT apply from CI against production until
-- this PR is reviewed. Apply this SQL FIRST, then merge the PR.
--
-- What this does
--   C4. members: drop anon policies/grants. Members read/update only their own
--       row. Protected columns (email, user_id, points, tier, member_number)
--       cannot be changed by members. Signup/link goes through a SECURITY
--       DEFINER RPC that validates an unused invite code.
--   C5. messages / purchases: drop anon read. Admins use is_admin(). Guests
--       read their booking through token-scoped RPCs. Members read their own
--       booking rows by ownership.
--   H3. Replace authenticated-ALL USING true policies with is_admin().
--       Keep public INSERT for quote_leads / team_applications (no SELECT).
--   invite_codes: remove public read. Validation is an RPC that returns
--       valid/invalid only.
--   get_member_stay (and related member RPCs): match bookings on the auth
--       user's verified email, not the mutable members.email column.
-- =============================================================================

begin;

-- ── Helpers ─────────────────────────────────────────────────────────────────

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

create or replace function public.auth_verified_email()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select nullif(lower(trim(u.email)), '')
  from auth.users u
  where u.id = (select auth.uid())
    and u.email_confirmed_at is not null;
$$;

comment on function public.auth_verified_email() is
  'Verified email of the signed-in auth user. Null when unsigned or unconfirmed.';

revoke all on function public.auth_verified_email() from public, anon;
grant execute on function public.auth_verified_email() to authenticated, service_role;

create or replace function public.current_member_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select m.id
  from public.members m
  where m.user_id = (select auth.uid())
  order by m.created_at
  limit 1;
$$;

revoke all on function public.current_member_id() from public, anon;
grant execute on function public.current_member_id() to authenticated, service_role;

create or replace function public.member_owns_booking(p_booking_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.bookings b
    join public.members m on m.user_id = (select auth.uid())
    where b.id = p_booking_id
      and (
        b.member_id = m.id
        or (jsonb_typeof(b.guest_member_ids) = 'array' and b.guest_member_ids ? m.id::text)
        or (
          public.auth_verified_email() is not null
          and lower(trim(b.guest_email)) = public.auth_verified_email()
        )
      )
  );
$$;

revoke all on function public.member_owns_booking(uuid) from public, anon;
grant execute on function public.member_owns_booking(uuid) to authenticated, service_role;

-- ── members ─────────────────────────────────────────────────────────────────

alter table public.members enable row level security;

revoke all on table public.members from anon;
revoke all on table public.members from public;
grant select, insert, update, delete on table public.members to authenticated;
grant all on table public.members to service_role;

drop policy if exists "anon_members_select" on public.members;
drop policy if exists "anon_members_update" on public.members;
drop policy if exists "anon_members_insert" on public.members;
drop policy if exists "admin_members_all" on public.members;
drop policy if exists "members_select_own" on public.members;
drop policy if exists "members_update_own" on public.members;
drop policy if exists "admin_select_members" on public.members;
drop policy if exists "admin_insert_members" on public.members;
drop policy if exists "admin_update_members" on public.members;
drop policy if exists "admin_delete_members" on public.members;

create policy "members_select_own"
  on public.members
  for select
  to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "members_update_own"
  on public.members
  for update
  to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()))
  with check (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "admin_insert_members"
  on public.members
  for insert
  to authenticated
  with check ((select public.is_admin()));

create policy "admin_delete_members"
  on public.members
  for delete
  to authenticated
  using ((select public.is_admin()));

create or replace function public.protect_member_columns()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  -- Definer RPCs and the table owner run as a privileged role, not PostgREST's
  -- authenticated/anon. Admins keep full updates through is_admin().
  if current_user not in ('authenticated', 'anon')
     or (select public.is_admin())
     or (select auth.role()) = 'service_role' then
    return new;
  end if;

  if new.email is distinct from old.email
     or new.user_id is distinct from old.user_id
     or new.points is distinct from old.points
     or new.tier is distinct from old.tier
     or new.member_number is distinct from old.member_number
     or new.total_stays is distinct from old.total_stays
     or new.member_since is distinct from old.member_since
     or new.created_at is distinct from old.created_at
     or new.tags is distinct from old.tags
     or new.admin_notes is distinct from old.admin_notes
  then
    raise exception 'Members cannot change protected profile fields';
  end if;

  return new;
end;
$$;

drop trigger if exists protect_member_columns on public.members;
create trigger protect_member_columns
  before update on public.members
  for each row
  execute procedure public.protect_member_columns();

-- ── invite_codes ────────────────────────────────────────────────────────────

alter table public.invite_codes enable row level security;

revoke all on table public.invite_codes from anon;
revoke all on table public.invite_codes from public;
grant select, insert, update, delete on table public.invite_codes to authenticated;
grant all on table public.invite_codes to service_role;

drop policy if exists "public read for validation" on public.invite_codes;
drop policy if exists "authenticated insert" on public.invite_codes;
drop policy if exists "authenticated update" on public.invite_codes;
drop policy if exists "admin_all_invite_codes" on public.invite_codes;
drop policy if exists "members_select_own_invite_codes" on public.invite_codes;
drop policy if exists "members_insert_own_invite_codes" on public.invite_codes;

create policy "admin_all_invite_codes"
  on public.invite_codes
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "members_select_own_invite_codes"
  on public.invite_codes
  for select
  to authenticated
  using (created_by = (select public.current_member_id()));

create policy "members_insert_own_invite_codes"
  on public.invite_codes
  for insert
  to authenticated
  with check (
    created_by = (select public.current_member_id())
    and type = 'member'
    and redeemed_by is null
  );

create or replace function public.validate_invite_code(p_code text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_code text;
  v_row public.invite_codes;
begin
  v_code := upper(trim(coalesce(p_code, '')));
  if v_code = '' then
    return json_build_object('valid', false);
  end if;

  select *
    into v_row
  from public.invite_codes ic
  where upper(ic.code) = v_code
  limit 1;

  if v_row.id is null
     or coalesce(v_row.active, false) is not true
     or v_row.redeemed_by is not null
     or (v_row.expires_at is not null and v_row.expires_at < now())
  then
    return json_build_object('valid', false);
  end if;

  return json_build_object('valid', true);
end;
$$;

comment on function public.validate_invite_code(text) is
  'Returns {valid:true} or {valid:false} for a signup invite code. Does not list codes.';

revoke all on function public.validate_invite_code(text) from public;
grant execute on function public.validate_invite_code(text) to anon, authenticated, service_role;

create or replace function public.register_member(p_name text, p_invite_code text)
returns json
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_email text;
  v_member public.members;
  v_code text;
  v_invite public.invite_codes;
  v_number text;
  v_name text;
begin
  v_uid := (select auth.uid());
  if v_uid is null then
    raise exception 'Sign in required';
  end if;

  v_email := public.auth_verified_email();
  if v_email is null then
    -- Fall back to JWT email when confirmation is not required yet, still
    -- bound to the signed-in user rather than a client-supplied address.
    v_email := nullif(lower(trim(auth.jwt() ->> 'email')), '');
  end if;
  if v_email is null then
    raise exception 'Verified email required';
  end if;

  v_name := left(trim(coalesce(p_name, '')), 200);

  select * into v_member
  from public.members m
  where m.user_id = v_uid
  order by m.created_at
  limit 1;

  if v_member.id is not null then
    return to_json(v_member);
  end if;

  -- Link an existing member row that matches the verified auth email.
  select * into v_member
  from public.members m
  where lower(trim(m.email)) = v_email
  limit 1;

  if v_member.id is not null then
    if v_member.user_id is not null and v_member.user_id <> v_uid then
      raise exception 'Member already linked';
    end if;
    update public.members
       set user_id = v_uid,
           name = case when coalesce(nullif(trim(name), ''), '') = '' then v_name else name end
     where id = v_member.id
    returning * into v_member;
    return to_json(v_member);
  end if;

  v_code := upper(trim(coalesce(p_invite_code, '')));
  if v_code = '' then
    raise exception 'Invite code required';
  end if;

  select * into v_invite
  from public.invite_codes ic
  where upper(ic.code) = v_code
  limit 1;

  if v_invite.id is null
     or coalesce(v_invite.active, false) is not true
     or v_invite.redeemed_by is not null
     or (v_invite.expires_at is not null and v_invite.expires_at < now())
  then
    raise exception 'Invalid or already used invite code';
  end if;

  v_number := public.generate_member_number();

  insert into public.members (user_id, email, name, member_number)
  values (v_uid, v_email, v_name, v_number)
  returning * into v_member;

  update public.invite_codes
     set redeemed_by = v_member.id,
         redeemed_at = now()
   where id = v_invite.id
     and redeemed_by is null;

  if v_invite.booking_id is not null then
    update public.bookings b
       set guest_member_ids = case
             when jsonb_typeof(b.guest_member_ids) = 'array' then b.guest_member_ids
             else '[]'::jsonb
           end || to_jsonb(v_member.id::text)
     where b.id = v_invite.booking_id
       and not (
         jsonb_typeof(b.guest_member_ids) = 'array'
         and b.guest_member_ids ? v_member.id::text
       );
  end if;

  return to_json(v_member);
end;
$$;

comment on function public.register_member(text, text) is
  'Creates or links the signed-in member. New rows require an unused invite code.';

revoke all on function public.register_member(text, text) from public, anon;
grant execute on function public.register_member(text, text) to authenticated, service_role;

-- ── messages ────────────────────────────────────────────────────────────────

alter table public.messages enable row level security;

revoke all on table public.messages from anon;
grant insert on table public.messages to anon;
grant select, insert, update, delete on table public.messages to authenticated;
grant all on table public.messages to service_role;

drop policy if exists "anon_read_messages" on public.messages;
drop policy if exists "anon_insert_messages" on public.messages;
drop policy if exists "admin_all_messages" on public.messages;
drop policy if exists "admin_select_messages" on public.messages;
drop policy if exists "admin_insert_messages" on public.messages;
drop policy if exists "admin_update_messages" on public.messages;
drop policy if exists "admin_delete_messages" on public.messages;
drop policy if exists "members_select_own_messages" on public.messages;
drop policy if exists "members_insert_own_messages" on public.messages;
drop policy if exists "anon_insert_guest_messages" on public.messages;

create policy "anon_insert_guest_messages"
  on public.messages
  for insert
  to anon
  with check (sender = 'guest');

create policy "admin_all_messages"
  on public.messages
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "members_select_own_messages"
  on public.messages
  for select
  to authenticated
  using ((select public.member_owns_booking(booking_id)));

create policy "members_insert_own_messages"
  on public.messages
  for insert
  to authenticated
  with check (
    sender = 'guest'
    and (select public.member_owns_booking(booking_id))
  );

create or replace function public.get_guest_messages(p_token text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_booking_id uuid;
  v_result json;
begin
  if p_token is null or length(trim(p_token)) < 16 then
    return '[]'::json;
  end if;

  select b.id into v_booking_id
  from public.bookings b
  where b.token = trim(p_token)
  limit 1;

  if v_booking_id is null then
    return '[]'::json;
  end if;

  select coalesce(json_agg(json_build_object(
           'id', m.id,
           'booking_id', m.booking_id,
           'sender', m.sender,
           'content', m.content,
           'read', m.read,
           'created_at', m.created_at
         ) order by m.created_at), '[]'::json)
    into v_result
  from public.messages m
  where m.booking_id = v_booking_id;

  return v_result;
end;
$$;

revoke all on function public.get_guest_messages(text) from public;
grant execute on function public.get_guest_messages(text) to anon, authenticated, service_role;

create or replace function public.mark_guest_messages_read(p_token text)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_booking_id uuid;
begin
  if p_token is null or length(trim(p_token)) < 16 then
    return false;
  end if;

  select b.id into v_booking_id
  from public.bookings b
  where b.token = trim(p_token)
  limit 1;

  if v_booking_id is null then
    return false;
  end if;

  update public.messages
     set read = true
   where booking_id = v_booking_id
     and sender = 'admin'
     and coalesce(read, false) = false;

  return true;
end;
$$;

revoke all on function public.mark_guest_messages_read(text) from public;
grant execute on function public.mark_guest_messages_read(text) to anon, authenticated, service_role;

-- ── purchases ───────────────────────────────────────────────────────────────

alter table public.purchases enable row level security;

revoke all on table public.purchases from anon;
grant insert on table public.purchases to anon;
grant select, insert, update, delete on table public.purchases to authenticated;
grant all on table public.purchases to service_role;

drop policy if exists "anon_read_purchases" on public.purchases;
drop policy if exists "anon_insert_purchases" on public.purchases;
drop policy if exists "admin_all_purchases" on public.purchases;
drop policy if exists "members_select_own_purchases" on public.purchases;
drop policy if exists "members_insert_own_purchases" on public.purchases;
drop policy if exists "anon_insert_guest_purchases" on public.purchases;

create policy "anon_insert_guest_purchases"
  on public.purchases
  for insert
  to anon
  with check (true);

create policy "admin_all_purchases"
  on public.purchases
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "members_select_own_purchases"
  on public.purchases
  for select
  to authenticated
  using ((select public.member_owns_booking(booking_id)));

create policy "members_insert_own_purchases"
  on public.purchases
  for insert
  to authenticated
  with check ((select public.member_owns_booking(booking_id)));

create or replace function public.get_guest_purchases(p_token text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_booking_id uuid;
  v_result json;
begin
  if p_token is null or length(trim(p_token)) < 16 then
    return '[]'::json;
  end if;

  select b.id into v_booking_id
  from public.bookings b
  where b.token = trim(p_token)
  limit 1;

  if v_booking_id is null then
    return '[]'::json;
  end if;

  select coalesce(json_agg(json_build_object(
           'id', p.id,
           'booking_id', p.booking_id,
           'item_type', p.item_type,
           'item_name', p.item_name,
           'amount', p.amount,
           'status', p.status,
           'created_at', p.created_at
         ) order by p.created_at), '[]'::json)
    into v_result
  from public.purchases p
  where p.booking_id = v_booking_id;

  return v_result;
end;
$$;

revoke all on function public.get_guest_purchases(text) from public;
grant execute on function public.get_guest_purchases(text) to anon, authenticated, service_role;

-- ── H3 admin-only policies ──────────────────────────────────────────────────

alter table public.points_history enable row level security;
alter table public.businesses enable row level security;
alter table public.quote_leads enable row level security;
alter table public.team_applications enable row level security;
alter table public.discount_codes enable row level security;

drop policy if exists "admin_points_all" on public.points_history;
drop policy if exists "anon_points_select" on public.points_history;
drop policy if exists "anon_points_insert" on public.points_history;
drop policy if exists "members_select_own_points" on public.points_history;

create policy "admin_points_all"
  on public.points_history
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "members_select_own_points"
  on public.points_history
  for select
  to authenticated
  using (member_id = (select public.current_member_id()));

revoke all on table public.points_history from anon;

drop policy if exists "admin_businesses_all" on public.businesses;
drop policy if exists "authenticated_read_active_businesses" on public.businesses;

create policy "admin_businesses_all"
  on public.businesses
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "authenticated_read_active_businesses"
  on public.businesses
  for select
  to authenticated
  using (active = true);

drop policy if exists "authenticated all" on public.quote_leads;
drop policy if exists "admin_all_quote_leads" on public.quote_leads;

create policy "admin_all_quote_leads"
  on public.quote_leads
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

revoke select, update, delete on table public.quote_leads from anon;
grant insert on table public.quote_leads to anon;

drop policy if exists "authenticated all" on public.team_applications;
drop policy if exists "admin_all_team_applications" on public.team_applications;

create policy "admin_all_team_applications"
  on public.team_applications
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

revoke select, update, delete on table public.team_applications from anon;
grant insert on table public.team_applications to anon;

drop policy if exists "Authenticated users can manage codes" on public.discount_codes;
drop policy if exists "admin_all_discount_codes" on public.discount_codes;

create policy "admin_all_discount_codes"
  on public.discount_codes
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ── Harden member stay RPCs: verified auth email, not members.email ─────────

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

  v_member_id := public.current_member_id();
  v_email := public.auth_verified_email();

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

  v_member_id := public.current_member_id();
  v_email := public.auth_verified_email();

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

create or replace function public.get_member_stay_smart_devices()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_member_id uuid;
  v_email text;
  v_property_id uuid;
  v_result json;
begin
  if (select auth.uid()) is null then
    return '[]'::json;
  end if;

  v_member_id := public.current_member_id();
  v_email := public.auth_verified_email();

  if v_member_id is null then
    return '[]'::json;
  end if;

  select b.property_id
    into v_property_id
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

  if v_property_id is null then
    return '[]'::json;
  end if;

  select coalesce(json_agg(json_build_object(
           'id', d.id,
           'property_id', d.property_id,
           'device_type', d.device_type,
           'provider', d.provider,
           'device_id', d.device_id,
           'name', d.name
         ) order by d.created_at), '[]'::json)
    into v_result
  from public.property_smart_devices d
  where d.property_id = v_property_id;

  return v_result;
end;
$$;

commit;
