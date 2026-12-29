-- Partner isolation checks. Run after setup_partner_rls.sql and the partner migration.
-- Usage: scripts/run-partner-rls-tests.sh

\set ON_ERROR_STOP on

-- Seed two partner orgs and one Bonsai home. Superuser bypasses RLS here.
insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-111111111111', 'admin@example.com'),
  ('22222222-2222-4222-8222-222222222222', 'cayman@example.com'),
  ('33333333-3333-4333-8333-333333333333', 'other@example.com')
on conflict (id) do nothing;

insert into public.partners (id, name, slug, primary_color, accent_color, is_default, active)
values
  ('c0000000-0000-4000-8000-00000000c401', 'Cayman Marshall', 'cayman-marshall', '#1B3A4B', '#C4A35A', false, true),
  ('d0000000-0000-4000-8000-00000000d401', 'Other Partner', 'other-partner', '#222222', '#AAAAAA', false, true)
on conflict (id) do nothing;

insert into public.partner_users (partner_id, user_id, role) values
  ('c0000000-0000-4000-8000-00000000c401', '22222222-2222-4222-8222-222222222222', 'manager'),
  ('d0000000-0000-4000-8000-00000000d401', '33333333-3333-4333-8333-333333333333', 'manager')
on conflict (partner_id, user_id) do nothing;

insert into public.properties (id, name, partner_id, active, door_code, wifi_password, city)
values
  ('a0000000-0000-4000-8000-00000000b001', 'Goldenwood', 'a0000000-0000-4000-8000-000000000001', true, 'SECRET1', 'wifi-secret', 'Muskoka'),
  ('c0000000-0000-4000-8000-00000000c402', 'Stone Ridge Estate', 'c0000000-0000-4000-8000-00000000c401', true, 'SECRET2', 'cayman-wifi', 'Gravenhurst'),
  ('d0000000-0000-4000-8000-00000000d402', 'Other Home', 'd0000000-0000-4000-8000-00000000d401', true, 'SECRET3', 'other-wifi', 'Bracebridge')
on conflict (id) do nothing;

insert into public.bookings (id, property_id, token, guest_name, check_in, check_out, status)
values
  ('a0000000-0000-4000-8000-00000000b101', 'a0000000-0000-4000-8000-00000000b001', 'bonsai-token-123456', 'Bonsai Guest', now(), now() + interval '2 days', 'upcoming'),
  ('c0000000-0000-4000-8000-00000000c101', 'c0000000-0000-4000-8000-00000000c402', 'cayman-token-123456', 'Cayman Guest', now(), now() + interval '2 days', 'upcoming'),
  ('d0000000-0000-4000-8000-00000000d101', 'd0000000-0000-4000-8000-00000000d402', 'other-token-1234567', 'Other Guest', now(), now() + interval '2 days', 'upcoming')
on conflict (id) do nothing;

-- Helper: fail if condition is not true
create or replace function pg_temp.assert(cond boolean, msg text)
returns void language plpgsql as $$
begin
  if cond is not true then
    raise exception 'ASSERT FAILED: %', msg;
  end if;
end;
$$;

-- 1. Existing Bonsai property belongs to the default org
select pg_temp.assert(
  (select partner_id from public.properties where name = 'Goldenwood') = 'a0000000-0000-4000-8000-000000000001',
  'Bonsai property should belong to the default org'
);

-- 2. public_properties lists Bonsai homes only
select pg_temp.assert(
  (select count(*) from public.public_properties where name = 'Goldenwood') = 1,
  'Bonsai listing should remain public'
);
select pg_temp.assert(
  (select count(*) from public.public_properties where name = 'Stone Ridge Estate') = 0,
  'Partner homes must not appear on Bonsai public listings'
);

-- 3. Public guidebook RPC omits secrets
select pg_temp.assert(
  (public.get_public_partner_properties('cayman-marshall')::text not like '%SECRET2%')
  and (public.get_public_partner_properties('cayman-marshall')::text not like '%cayman-wifi%')
  and (public.get_public_partner_properties('cayman-marshall')::text like '%Stone Ridge Estate%'),
  'Public partner guidebook must omit door codes and wifi passwords'
);

-- 4. Stay token still returns secrets to the guest stay RPC
select pg_temp.assert(
  (public.get_guest_stay_property('cayman-token-123456') ->> 'door_code') = 'SECRET2',
  'Token-gated stay RPC should still return the door code'
);
select pg_temp.assert(
  (public.get_guest_stay_property('cayman-token-123456') -> 'partner' ->> 'slug') = 'cayman-marshall',
  'Stay RPC should include partner branding'
);

-- 5. anon cannot read partners / properties / bookings
set role anon;
select set_config('request.jwt.claim.role', 'anon', false);
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claims', '{}', false);

do $$
begin
  begin
    perform 1 from public.partners;
    raise exception 'ASSERT FAILED: anon should not read partners';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform 1 from public.properties;
    raise exception 'ASSERT FAILED: anon should not read properties';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform 1 from public.bookings;
    raise exception 'ASSERT FAILED: anon should not read bookings';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

reset role;

-- 6. Cayman staff see only Cayman rows
set role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', false);
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
select set_config('request.jwt.claims', '{"app_metadata":{}}', false);

select pg_temp.assert((select count(*) from public.properties) = 1, 'Cayman staff should see one property');
select pg_temp.assert((select name from public.properties) = 'Stone Ridge Estate', 'Cayman staff should see Stone Ridge only');
select pg_temp.assert((select count(*) from public.bookings) = 1, 'Cayman staff should see one booking');
select pg_temp.assert((select guest_name from public.bookings) = 'Cayman Guest', 'Cayman staff should see Cayman booking only');
select pg_temp.assert((select count(*) from public.partners) = 1, 'Cayman staff should see only their partner row');

-- cannot read Bonsai admin-equivalent data
select pg_temp.assert(
  (select count(*) from public.properties where name = 'Goldenwood') = 0,
  'Partner staff must not see Bonsai properties'
);

reset role;

-- 7. Other partner cannot see Cayman
set role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', false);
select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', false);
select set_config('request.jwt.claims', '{"app_metadata":{}}', false);

select pg_temp.assert((select name from public.properties) = 'Other Home', 'Other partner sees only their home');
select pg_temp.assert((select count(*) from public.bookings where guest_name = 'Cayman Guest') = 0, 'Other partner must not see Cayman bookings');

reset role;

-- 8. Bonsai admin sees all
set role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', false);
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
select set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', false);

select pg_temp.assert((select count(*) from public.properties) = 3, 'Admin should see every property');
select pg_temp.assert((select count(*) from public.bookings) = 3, 'Admin should see every booking');
select pg_temp.assert((select count(*) from public.partners) = 3, 'Admin should see every partner');

reset role;

-- 9. Availability RPC stays Bonsai-only
select pg_temp.assert(
  (select count(*) from public.get_property_booked_ranges('a0000000-0000-4000-8000-00000000b001')) = 1,
  'Bonsai availability should still work'
);
select pg_temp.assert(
  (select count(*) from public.get_property_booked_ranges('c0000000-0000-4000-8000-00000000c402')) = 0,
  'Partner property dates must not leak through the public Bonsai availability RPC'
);

-- 10. Pricing RLS
insert into public.partner_pricing (
  partner_id, contact_name, contact_email, status, price_per_property, discount_percent, listed_on_website, discount_override
) values
  ('c0000000-0000-4000-8000-00000000c401', 'Nick / Jeff', 'rentals@example.com', 'pilot', 10.00, 0.00, false, false),
  ('d0000000-0000-4000-8000-00000000d401', 'Other Contact', 'other@example.com', 'lead', 10.00, 0, false, false)
on conflict (partner_id) do update
  set discount_percent = excluded.discount_percent,
      listed_on_website = excluded.listed_on_website,
      discount_override = excluded.discount_override,
      status = excluded.status;

select pg_temp.assert(
  public.listing_discount_percent(false, 3) = 0
  and public.listing_discount_percent(true, 1) = 25
  and public.listing_discount_percent(true, 4) = 25
  and public.listing_discount_percent(true, 5) = 50,
  'Listing discount rule should be 0 / 25 / 50'
);

set role anon;
select set_config('request.jwt.claim.role', 'anon', false);
do $$
begin
  begin
    perform 1 from public.partner_pricing;
    raise exception 'ASSERT FAILED: anon should not read partner_pricing';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;
reset role;

set role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', false);
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
select set_config('request.jwt.claims', '{"app_metadata":{}}', false);

select pg_temp.assert((select count(*) from public.partner_pricing) = 1, 'Cayman staff should see only their pricing row');
select pg_temp.assert((select discount_percent from public.partner_pricing) = 0, 'Unlisted Cayman staff should see the 0% listing discount');
select pg_temp.assert((select count(*) from public.partner_pricing where partner_id = 'd0000000-0000-4000-8000-00000000d401') = 0, 'Cayman staff must not see other partner pricing');

do $$
begin
  begin
    update public.partner_pricing set discount_percent = 50;
    if found then
      raise exception 'ASSERT FAILED: partner staff must not update pricing';
    end if;
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

select pg_temp.assert(
  (public.get_partner_plan_summary() ->> 'monthly_total')::numeric = 10.00,
  'Unlisted partner plan summary should compute 1 x 10 x 1.00 = 10.00'
);

reset role;

set role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', false);
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
select set_config('request.jwt.claims', '{"email":"admin@example.com","app_metadata":{"role":"admin"}}', false);

select pg_temp.assert((select count(*) from public.partner_pricing) = 2, 'Admin should see every partner pricing row');

update public.partner_pricing
   set listed_on_website = true,
       discount_override = false
 where partner_id = 'c0000000-0000-4000-8000-00000000c401';

select pg_temp.assert(
  (select discount_percent from public.partner_pricing where partner_id = 'c0000000-0000-4000-8000-00000000c401') = 25,
  'Listing 1 home should apply the 25% discount automatically'
);

insert into public.properties (id, name, partner_id, active)
values
  ('c0000000-0000-4000-8000-00000000c403', 'Home 2', 'c0000000-0000-4000-8000-00000000c401', true),
  ('c0000000-0000-4000-8000-00000000c404', 'Home 3', 'c0000000-0000-4000-8000-00000000c401', true),
  ('c0000000-0000-4000-8000-00000000c405', 'Home 4', 'c0000000-0000-4000-8000-00000000c401', true),
  ('c0000000-0000-4000-8000-00000000c406', 'Home 5', 'c0000000-0000-4000-8000-00000000c401', true);

select pg_temp.assert(
  (select discount_percent from public.partner_pricing where partner_id = 'c0000000-0000-4000-8000-00000000c401') = 50,
  '50% off for partners listing 5+ homes should apply automatically'
);

update public.partner_pricing
   set discount_percent = 50,
       discount_override = true
 where partner_id = 'c0000000-0000-4000-8000-00000000c401';

select pg_temp.assert(
  (select count(*) from public.partner_pricing_history where partner_id = 'c0000000-0000-4000-8000-00000000c401' and new_discount_percent = 50) = 1,
  'Discount changes should be logged'
);
select pg_temp.assert(
  (select changed_by_email from public.partner_pricing_history where new_discount_percent = 50 limit 1) = 'admin@example.com',
  'Discount history should record who changed it'
);

reset role;

set role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', false);
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
select set_config('request.jwt.claims', '{"app_metadata":{}}', false);

select pg_temp.assert((select count(*) from public.partner_pricing_history) = 0, 'Partner staff must not read pricing history');

reset role;

select 'partner RLS tests passed' as result;
