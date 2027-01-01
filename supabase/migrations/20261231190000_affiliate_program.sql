-- Bonsai Stays affiliate program.
-- Apply after this PR is approved. Do not apply from this preview branch
-- against production until that review is complete.
--
-- Separate from the existing $50 refer-a-friend program.
-- Public signup goes through a Netlify function with the service role.
-- anon has no insert or select on these tables.

begin;

-- Admin policies call this. Recreate the same check used by the portal lockdown.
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

create table if not exists public.affiliates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  first_name text not null,
  last_name text not null,
  email text not null,
  phone text,
  website text,
  audience text not null,
  preferred_code text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'denied')),
  code text,
  terms_accepted_at timestamptz,
  terms_version text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  constraint affiliates_email_key unique (email),
  constraint affiliates_code_key unique (code)
);

create table if not exists public.affiliate_redemptions (
  id uuid primary key default gen_random_uuid(),
  affiliate_id uuid not null references public.affiliates (id) on delete cascade,
  kind text not null check (kind in ('booking', 'order')),
  booking_id uuid,
  order_id uuid,
  code text not null,
  net_cents integer not null check (net_cents >= 0),
  reward_cents integer not null check (reward_cents >= 0),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'paid', 'void')),
  eligible_at timestamptz,
  created_at timestamptz not null default now(),
  constraint affiliate_redemptions_one_target check (
    (kind = 'booking' and booking_id is not null and order_id is null)
    or (kind = 'order' and order_id is not null and booking_id is null)
  )
);

create unique index if not exists affiliate_redemptions_booking_uidx
  on public.affiliate_redemptions (booking_id)
  where booking_id is not null;

create unique index if not exists affiliate_redemptions_order_uidx
  on public.affiliate_redemptions (order_id)
  where order_id is not null;

create index if not exists affiliate_redemptions_affiliate_idx
  on public.affiliate_redemptions (affiliate_id, status);

alter table public.affiliates enable row level security;
alter table public.affiliate_redemptions enable row level security;

revoke all on table public.affiliates from anon, authenticated;
revoke all on table public.affiliate_redemptions from anon, authenticated;
grant select on table public.affiliates to authenticated;
grant select on table public.affiliate_redemptions to authenticated;
grant select, insert, update, delete on table public.affiliates to service_role;
grant select, insert, update, delete on table public.affiliate_redemptions to service_role;

drop policy if exists affiliates_select_own on public.affiliates;
create policy affiliates_select_own
  on public.affiliates
  for select
  to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

drop policy if exists affiliate_redemptions_select_own on public.affiliate_redemptions;
create policy affiliate_redemptions_select_own
  on public.affiliate_redemptions
  for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1
      from public.affiliates a
      where a.id = affiliate_id
        and a.user_id = (select auth.uid())
    )
  );

-- Stay completion and order shipment make a pending reward approvable.
-- Cancel and refund void it. Paid rewards stay paid.
create or replace function public.affiliate_sync_booking_reward()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status in ('cancelled', 'canceled') then
    update public.affiliate_redemptions
      set status = 'void'
      where booking_id = new.id
        and status in ('pending', 'approved');
  elsif new.check_out is not null and new.check_out <= now()
    and coalesce(new.status, '') not in ('cancelled', 'canceled', 'pending_payment') then
    update public.affiliate_redemptions
      set eligible_at = coalesce(eligible_at, now())
      where booking_id = new.id
        and status = 'pending'
        and eligible_at is null;
  end if;
  return new;
end;
$$;

drop trigger if exists affiliate_sync_booking_reward on public.bookings;
create trigger affiliate_sync_booking_reward
  after update of status, check_out on public.bookings
  for each row
  execute procedure public.affiliate_sync_booking_reward();

create or replace function public.affiliate_sync_order_reward()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status in ('cancelled', 'refunded') then
    update public.affiliate_redemptions
      set status = 'void'
      where order_id = new.id
        and status in ('pending', 'approved');
  elsif new.status in ('shipped', 'delivered') then
    update public.affiliate_redemptions
      set eligible_at = coalesce(eligible_at, now())
      where order_id = new.id
        and status = 'pending'
        and eligible_at is null;
  end if;
  return new;
end;
$$;

drop trigger if exists affiliate_sync_order_reward on public.orders;
create trigger affiliate_sync_order_reward
  after update of status on public.orders
  for each row
  execute procedure public.affiliate_sync_order_reward();

revoke all on function public.affiliate_sync_booking_reward() from public, anon, authenticated;
revoke all on function public.affiliate_sync_order_reward() from public, anon, authenticated;

commit;
