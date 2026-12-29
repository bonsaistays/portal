-- =============================================================================
-- OPTIONAL seed: Cayman Marshall pilot partner
-- Do NOT apply automatically. Do NOT run against production until Daniel
-- approves the partner migration AND this seed.
--
-- Creates:
--   - partner "Cayman Marshall" (slug cayman-marshall)
--   - property Stone Ridge Estate, 1080 Whitehead Farm Rd, Gravenhurst
--
-- Placeholder branding only. No door codes, wifi passwords, iCal URLs, or
-- other secrets. Bonsai creates partner staff logins manually in v1; there
-- is no public partner signup. After creating the auth user, link it with:
--   insert into partner_users (partner_id, user_id, role)
--   values ('c0000000-0000-4000-8000-00000000c401', '<auth user uuid>', 'manager');
-- =============================================================================

begin;

insert into public.partners (
  id, name, slug, logo_url, primary_color, accent_color,
  support_email, support_phone, custom_domain, is_default, active
)
values (
  'c0000000-0000-4000-8000-00000000c401',
  'Cayman Marshall',
  'cayman-marshall',
  null,
  '#1B3A4B',
  '#C4A35A',
  'rentals@example.com',
  '+1-555-0100',
  null,
  false,
  true
)
on conflict (id) do update
  set name = excluded.name,
      slug = excluded.slug,
      primary_color = excluded.primary_color,
      accent_color = excluded.accent_color,
      support_email = excluded.support_email,
      support_phone = excluded.support_phone,
      active = true,
      updated_at = now();

insert into public.partner_pricing (
  partner_id, contact_name, contact_email, contact_phone,
  status, price_per_property, discount_percent, listed_on_website,
  notes, start_date, currency
)
values (
  'c0000000-0000-4000-8000-00000000c401',
  'Nick / Jeff',
  'rentals@example.com',
  '+1-555-0100',
  'pilot',
  10.00,
  0.00,
  false,
  'Placeholder pilot pricing. Unlisted partners get 0%. Listing 1-4 homes gets 25%. 50% off for partners listing 5+ homes. listed-on-website stays false until Daniel decides.',
  current_date,
  'CAD'
)
on conflict (partner_id) do update
  set contact_name = excluded.contact_name,
      contact_email = excluded.contact_email,
      contact_phone = excluded.contact_phone,
      status = excluded.status,
      price_per_property = excluded.price_per_property,
      discount_percent = excluded.discount_percent,
      listed_on_website = excluded.listed_on_website,
      notes = excluded.notes,
      start_date = excluded.start_date,
      currency = excluded.currency;

insert into public.properties (
  id,
  partner_id,
  name,
  address,
  city,
  region,
  description,
  welcome_message,
  parking_info,
  house_rules,
  check_in_instructions,
  checkout_instructions,
  local_tips,
  wifi_name,
  wifi_password,
  door_code,
  host_phone,
  active
)
values (
  'c0000000-0000-4000-8000-00000000c402',
  'c0000000-0000-4000-8000-00000000c401',
  'Stone Ridge Estate',
  '1080 Whitehead Farm Rd, Gravenhurst, Ontario',
  'Gravenhurst',
  'Muskoka',
  'Pilot partner listing for the white-label guest guidebook. Replace this copy with the live house manual.',
  'Welcome to Stone Ridge Estate. Your hosts Nick and Jeff are glad you are here. Use this guidebook for arrival, wifi, parking, and house notes.',
  'Park on the driveway at 1080 Whitehead Farm Rd. Leave space for other guests and do not block the road.',
  E'• No parties or events\n• Quiet hours 10 PM – 8 AM\n• No smoking indoors\n• Please respect the neighbours\n• Report any damage to your host',
  'Check-in is from 4:00 PM. Your host will share the door code on your private stay link on arrival day. Do not share access details.',
  'Check-out is by 11:00 AM. Please start the dishwasher, bag garbage, and lock the doors.',
  E'• Downtown Gravenhurst for groceries and coffee\n• Muskoka wharf and nearby lakes for a walk\n• Ask your host for restaurant reservations',
  null,
  null,
  null,
  '+1-555-0100',
  true
)
on conflict (id) do update
  set partner_id = excluded.partner_id,
      name = excluded.name,
      address = excluded.address,
      city = excluded.city,
      welcome_message = excluded.welcome_message,
      parking_info = excluded.parking_info,
      house_rules = excluded.house_rules,
      check_in_instructions = excluded.check_in_instructions,
      checkout_instructions = excluded.checkout_instructions,
      local_tips = excluded.local_tips,
      wifi_password = null,
      door_code = null,
      active = true;

commit;
