-- =============================================================================
-- Partner CRM pricing
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Idempotent. Safe to re-run. Review, then apply AFTER
-- 20261229250000_white_label_partners.sql. Do not apply from CI against
-- production until that review is complete.
--
-- What this does
--   1. Adds partner_pricing: contact, status, price per property, discount,
--      listed-on-website, notes, start date. Default price is 10.00 CAD.
--   2. Discount is per partner (0–100), not a global rate. Listing rule:
--      0% unlisted, 25% for 1-4 listed homes, 50% off for partners listing
--      5+ homes. Admins can override per customer.
--   3. partner_pricing_history logs discount changes with who and when.
--   4. RLS: only Bonsai admins can write pricing. Partner staff may SELECT
--      only their own plan row. Nobody except admin can read history.
--   5. Creates a pricing row for every non-default partner.
--
-- No invoicing or charging. Monthly total is computed in the admin UI:
--   active_property_count * price_per_property * (1 - discount_percent/100)
--
-- v1 guest URLs remain /p/<partner-slug>/. Custom domains are a future paid
-- add-on. Bonsai creates partner staff logins manually; there is no public
-- partner signup route.
-- =============================================================================

begin;

create table if not exists public.partner_pricing (
  partner_id            uuid primary key references public.partners(id) on delete cascade,
  contact_name          text,
  contact_email         text,
  contact_phone         text,
  status                text not null default 'lead'
                          check (status in ('lead', 'pilot', 'active', 'paused')),
  price_per_property    numeric(10,2) not null default 10.00
                          check (price_per_property >= 0),
  discount_percent      numeric(5,2) not null default 0
                          check (discount_percent >= 0 and discount_percent <= 100),
  listed_on_website     boolean not null default false,
  notes                 text,
  start_date            date,
  currency              text not null default 'CAD',
  updated_at            timestamptz not null default now(),
  updated_by            uuid
);

comment on table public.partner_pricing is
  'Per-partner guest-app pricing. Discount is customizable per customer. 50% off for partners listing 5+ homes.';

create table if not exists public.partner_pricing_history (
  id                      uuid primary key default gen_random_uuid(),
  partner_id              uuid not null references public.partners(id) on delete cascade,
  old_discount_percent    numeric(5,2),
  new_discount_percent    numeric(5,2) not null,
  changed_by              uuid,
  changed_by_email        text,
  changed_at              timestamptz not null default now()
);

create index if not exists partner_pricing_history_partner_idx
  on public.partner_pricing_history (partner_id, changed_at desc);

comment on table public.partner_pricing_history is
  'Discount change log for partner pricing. Admin read only.';

insert into public.partner_pricing (partner_id, contact_email, contact_phone, status, price_per_property, discount_percent, listed_on_website)
select o.id, o.support_email, o.support_phone, 'lead', 10.00, 0, false
from public.partners o
where o.is_default is not true
on conflict (partner_id) do nothing;

create or replace function public.ensure_partner_pricing()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.is_default is not true then
    insert into public.partner_pricing (partner_id, contact_email, contact_phone)
    values (new.id, new.support_email, new.support_phone)
    on conflict (partner_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists ensure_partner_pricing on public.partners;
create trigger ensure_partner_pricing
  after insert on public.partners
  for each row
  execute procedure public.ensure_partner_pricing();

create or replace function public.touch_partner_pricing()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.updated_at := now();
  new.updated_by := (select auth.uid());
  return new;
end;
$$;

drop trigger if exists touch_partner_pricing on public.partner_pricing;
create trigger touch_partner_pricing
  before update on public.partner_pricing
  for each row
  execute procedure public.touch_partner_pricing();

create or replace function public.log_partner_discount_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE'
     and new.discount_percent is distinct from old.discount_percent then
    insert into public.partner_pricing_history (
      partner_id, old_discount_percent, new_discount_percent,
      changed_by, changed_by_email
    ) values (
      new.partner_id,
      old.discount_percent,
      new.discount_percent,
      (select auth.uid()),
      nullif(auth.jwt() ->> 'email', '')
    );
  end if;
  return new;
end;
$$;

drop trigger if exists log_partner_discount_change on public.partner_pricing;
create trigger log_partner_discount_change
  after update on public.partner_pricing
  for each row
  execute procedure public.log_partner_discount_change();

alter table public.partner_pricing enable row level security;
alter table public.partner_pricing_history enable row level security;

revoke all on table public.partner_pricing from anon, public;
revoke all on table public.partner_pricing_history from anon, public;
grant select, insert, update, delete on table public.partner_pricing to authenticated;
grant select on table public.partner_pricing_history to authenticated;
grant all on table public.partner_pricing to service_role;
grant all on table public.partner_pricing_history to service_role;

drop policy if exists "admin_all_partner_pricing" on public.partner_pricing;
drop policy if exists "partner_select_own_pricing" on public.partner_pricing;
drop policy if exists "admin_select_partner_pricing_history" on public.partner_pricing_history;
drop policy if exists "admin_insert_partner_pricing_history" on public.partner_pricing_history;

create policy "admin_all_partner_pricing"
  on public.partner_pricing
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "partner_select_own_pricing"
  on public.partner_pricing
  for select
  to authenticated
  using (partner_id = (select public.current_partner_id()));

create policy "admin_select_partner_pricing_history"
  on public.partner_pricing_history
  for select
  to authenticated
  using ((select public.is_admin()));

-- History rows are written by the security definer trigger. Admins do not
-- insert history by hand.

create or replace function public.get_partner_plan_summary()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_partner_id uuid;
  v_count int;
  v_row public.partner_pricing;
  v_total numeric(12,2);
begin
  if (select public.is_admin()) then
    return null;
  end if;

  v_partner_id := public.current_partner_id();
  if v_partner_id is null then
    return null;
  end if;

  select * into v_row
  from public.partner_pricing p
  where p.partner_id = v_partner_id;

  if v_row.partner_id is null then
    return null;
  end if;

  select count(*) into v_count
  from public.properties pr
  where pr.partner_id = v_partner_id
    and pr.active is true;

  v_total := round(v_count * v_row.price_per_property * (1 - (v_row.discount_percent / 100.0)), 2);

  return json_build_object(
    'partner_id', v_row.partner_id,
    'status', v_row.status,
    'price_per_property', v_row.price_per_property,
    'discount_percent', v_row.discount_percent,
    'listed_on_website', v_row.listed_on_website,
    'currency', v_row.currency,
    'start_date', v_row.start_date,
    'active_property_count', v_count,
    'monthly_total', v_total
  );
end;
$$;

comment on function public.get_partner_plan_summary() is
  'Read-only plan summary for the signed-in partner staff member. Omits notes and other partners.';

revoke all on function public.get_partner_plan_summary() from public, anon;
grant execute on function public.get_partner_plan_summary() to authenticated, service_role;

create or replace function public.admin_partner_crm_rows()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_result json;
begin
  if not (select public.is_admin()) then
    raise exception 'Admins only';
  end if;

  select coalesce(json_agg(row_to_json(s) order by s.name), '[]'::json)
    into v_result
  from (
    select
      o.id,
      o.name,
      o.slug,
      o.is_default,
      p.contact_name,
      p.contact_email,
      p.contact_phone,
      p.status,
      p.price_per_property,
      p.discount_percent,
      p.listed_on_website,
      p.notes,
      p.start_date,
      p.currency,
      (
        select count(*)::int
        from public.properties pr
        where pr.partner_id = o.id
          and pr.active is true
      ) as active_property_count,
      round(
        (
          select count(*)::numeric
          from public.properties pr
          where pr.partner_id = o.id
            and pr.active is true
        ) * coalesce(p.price_per_property, 10.00) * (1 - (coalesce(p.discount_percent, 0) / 100.0))
      , 2) as monthly_total
    from public.partners o
    left join public.partner_pricing p on p.partner_id = o.id
    where o.is_default is not true
  ) s;

  return v_result;
end;
$$;

comment on function public.admin_partner_crm_rows() is
  'Admin CRM list of partner orgs with pricing and computed monthly totals.';

revoke all on function public.admin_partner_crm_rows() from public, anon;
grant execute on function public.admin_partner_crm_rows() to authenticated, service_role;

commit;
