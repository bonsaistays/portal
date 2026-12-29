-- =============================================================================
-- Partner listing discount rule
-- Target: Supabase project bonsai-portal (zmbhpebiiyqdfqznruwz)
--
-- Idempotent. Safe to re-run. Review, then apply AFTER
-- 20261229230000_partner_pricing.sql. Do not apply from CI against
-- production until that review is complete.
--
-- Final pricing rule
--   - Unlisted partners: 0%
--   - Partners listing 1 to 4 homes on the Bonsai website: 25%
--   - 50% off for partners listing 5+ homes
--   - Admins can still override the discount per customer in the CRM
--   - Discount changes continue to log in partner_pricing_history
-- =============================================================================

begin;

alter table public.partner_pricing
  add column if not exists discount_override boolean not null default false;

comment on column public.partner_pricing.discount_override is
  'True when an admin set a custom discount. False means the listing rule applies automatically.';

create or replace function public.listing_discount_percent(p_listed boolean, p_listed_count integer)
returns numeric
language sql
immutable
as $$
  select case
    when p_listed is not true or coalesce(p_listed_count, 0) < 1 then 0
    when p_listed_count >= 5 then 50
    else 25
  end;
$$;

comment on function public.listing_discount_percent(boolean, integer) is
  'Standard listing discount: 0% unlisted, 25% for 1-4 listed homes, 50% off for partners listing 5+ homes.';

revoke all on function public.listing_discount_percent(boolean, integer) from public;
grant execute on function public.listing_discount_percent(boolean, integer) to authenticated, service_role;

create or replace function public.partner_listed_home_count(p_partner_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int
  from public.properties p
  where p.partner_id = p_partner_id
    and p.active is true;
$$;

revoke all on function public.partner_listed_home_count(uuid) from public, anon;
grant execute on function public.partner_listed_home_count(uuid) to authenticated, service_role;

create or replace function public.apply_listing_discount(p_partner_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_listed boolean;
  v_override boolean;
  v_count integer;
  v_discount numeric(5,2);
begin
  if p_partner_id is null then
    return;
  end if;

  select listed_on_website, discount_override
    into v_listed, v_override
  from public.partner_pricing
  where partner_id = p_partner_id;

  if not found or v_override is true then
    return;
  end if;

  v_count := public.partner_listed_home_count(p_partner_id);
  v_discount := public.listing_discount_percent(v_listed, case when v_listed then v_count else 0 end);

  update public.partner_pricing
     set discount_percent = v_discount
   where partner_id = p_partner_id
     and discount_override is not true
     and discount_percent is distinct from v_discount;
end;
$$;

revoke all on function public.apply_listing_discount(uuid) from public, anon, authenticated;
grant execute on function public.apply_listing_discount(uuid) to service_role;

create or replace function public.partner_pricing_apply_listing_discount()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.apply_listing_discount(new.partner_id);
  return new;
end;
$$;

drop trigger if exists partner_pricing_apply_listing_discount on public.partner_pricing;
create trigger partner_pricing_apply_listing_discount
  after insert or update of listed_on_website, discount_override
  on public.partner_pricing
  for each row
  execute procedure public.partner_pricing_apply_listing_discount();

create or replace function public.properties_apply_listing_discount()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.apply_listing_discount(old.partner_id);
    return old;
  end if;

  perform public.apply_listing_discount(new.partner_id);
  if tg_op = 'UPDATE' and old.partner_id is distinct from new.partner_id then
    perform public.apply_listing_discount(old.partner_id);
  end if;
  return new;
end;
$$;

drop trigger if exists properties_apply_listing_discount on public.properties;
create trigger properties_apply_listing_discount
  after insert or update of partner_id, active or delete
  on public.properties
  for each row
  execute procedure public.properties_apply_listing_discount();

-- Recalculate existing non-override rows.
select public.apply_listing_discount(partner_id)
from public.partner_pricing
where discount_override is not true;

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
    'discount_override', v_row.discount_override,
    'listed_on_website', v_row.listed_on_website,
    'currency', v_row.currency,
    'start_date', v_row.start_date,
    'active_property_count', v_count,
    'monthly_total', v_total
  );
end;
$$;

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
      p.discount_override,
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
      public.listing_discount_percent(
        coalesce(p.listed_on_website, false),
        case when coalesce(p.listed_on_website, false) then (
          select count(*)::int from public.properties pr
          where pr.partner_id = o.id and pr.active is true
        ) else 0 end
      ) as listing_discount_percent,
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

commit;
