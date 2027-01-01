-- =============================================================================
-- Bon Voyage stay points: floor(CAD dollars before redemption) × tier rate.
-- Apply AFTER this PR is approved. Do not apply from CI against production
-- until that review is complete.
--
-- This replaces award_checkout_points only. It does not update members.points,
-- points_history, or bookings that already have points_awarded = true.
-- Eligibility is unchanged: status checked_out, points_awarded false, member set.
-- =============================================================================

begin;

create or replace function public.award_checkout_points()
returns integer
language plpgsql
as $function$
declare
  rec record;
  pts integer;
  awarded integer := 0;
  rate numeric;
  redeem numeric;
  dollars numeric;
begin
  for rec in
    select b.id, b.member_id, b.total_price, b.amount_paid_cents, b.points_redeemed,
           b.source, b.currency, m.tier
    from bookings b
    join members m on m.id = b.member_id
    where b.status = 'checked_out'
      and b.points_awarded = false
      and coalesce(b.currency, 'CAD') = 'CAD'
  loop
    rate := case rec.tier
      when 'Platinum' then 1.5
      when 'Gold' then 1.25
      else 1.0
    end;
    redeem := case rec.tier
      when 'Platinum' then 75
      when 'Gold' then 90
      else 100
    end;

    if rec.amount_paid_cents is not null and rec.amount_paid_cents > 0 then
      dollars := (rec.amount_paid_cents / 100.0)
        + (coalesce(rec.points_redeemed, 0) / redeem);
    elsif rec.source = 'guesty' then
      dollars := coalesce(rec.total_price, 0);
    else
      dollars := coalesce(rec.total_price, 0) / 100.0;
    end if;

    if dollars <= 0 then
      continue;
    end if;

    pts := floor(floor(dollars) * rate);
    if pts <= 0 then
      continue;
    end if;

    update members set points = points + pts,
      tier = case
        when points + pts >= 10000 then 'Platinum'
        when points + pts >= 2000 then 'Gold'
        else 'Black'
      end
    where id = rec.member_id;

    update bookings set points_awarded = true where id = rec.id;
    awarded := awarded + 1;
  end loop;
  return awarded;
end;
$function$;

commit;
