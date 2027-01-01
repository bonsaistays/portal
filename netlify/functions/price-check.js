/**
 * Bonsai Stays — Public Price Check
 * GET  ?property_id=X&check_in=YYYY-MM-DD&check_out=YYYY-MM-DD
 *
 * Returns the full pricing breakdown for a stay:
 *   nights, nightly_total, fees_breakdown, grand_total
 *
 * Availability uses the same blocked-night set as the listing calendar:
 * portal calendar blocks plus booked stay nights, check-out exclusive.
 *
 * Note: markup % and per-date base prices are NOT exposed — guests see only
 * the final guest-facing prices (base × markup applied transparently).
 *
 * No authentication required — public pricing endpoint.
 */

const { createClient } = require('@supabase/supabase-js');
const { guestNightlyPriceForDate } = require('./lib/guesty-price');
const { dateOnly, eachNight, evaluateStay } = require('./lib/stay-dates');
const { blockedDatesForProperty } = require('./lib/listing-availability');

const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;

exports.handler = async (event) => {
  const h = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: h, body: '' };
  if (event.httpMethod !== 'GET') return { statusCode: 405, headers: h, body: JSON.stringify({ error: 'GET only' }) };

  const qs          = event.queryStringParameters || {};
  const property_id = qs.property_id;
  const check_in    = dateOnly(qs.check_in);
  const check_out   = dateOnly(qs.check_out);
  const minNights   = qs.min_nights;

  if (!property_id || !check_in || !check_out)
    return { statusCode: 400, headers: h, body: JSON.stringify({ error: 'property_id, check_in and check_out required' }) };

  if (!SB_KEY) return { statusCode: 500, headers: h, body: JSON.stringify({ error: 'Server not configured' }) };

  const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });

  try {
    const stayNights = eachNight(check_in, check_out);
    if (stayNights.length < 1) {
      return { statusCode: 400, headers: h, body: JSON.stringify({ error: 'Check-out must be after check-in' }) };
    }

    const [{ data: pricedProp }, { data: overrides }, { data: fees }, discountRes, blockedDates] = await Promise.all([
      sb.from('properties').select('price, markup_percent, extra_fees, cleaning_fee, discount_type, discount_value').eq('id', property_id).single(),
      sb.from('property_calendar_overrides').select('date, is_blocked, custom_price')
        .eq('property_id', property_id).gte('date', check_in).lt('date', check_out),
      sb.from('property_fees').select('id, name, amount, fee_type')
        .eq('property_id', property_id).eq('is_active', true),
      sb.from('property_discount_ranges').select('start_date, end_date, discount_type, discount_value, updated_at, created_at')
        .eq('property_id', property_id).lte('start_date', check_out).gte('end_date', check_in),
      blockedDatesForProperty(sb, property_id),
    ]);

    let property = pricedProp;
    if (!property) {
      const fallback = await sb.from('properties').select('price, markup_percent, extra_fees, cleaning_fee').eq('id', property_id).single();
      property = fallback.data;
    }
    const discountRanges = discountRes?.error ? [] : (discountRes?.data || []);

    if (!property) return { statusCode: 404, headers: h, body: JSON.stringify({ error: 'Property not found' }) };

    const stay = evaluateStay({
      checkIn: check_in,
      checkOut: check_out,
      blockedDates,
      minNights,
    });
    if (!stay.available) {
      return {
        statusCode: 200,
        headers: h,
        body: JSON.stringify({
          available: false,
          reason: stay.reason,
          blocked_date: stay.blocked_date || null,
          min_nights: stay.min_nights || null,
          message: stay.message,
        }),
      };
    }

    const nights = stayNights.length;
    const basePrice  = property.price || 0;
    const overrideMap = {};
    (overrides || []).forEach((o) => { overrideMap[dateOnly(o.date)] = o; });

    let nightlyTotal = 0;
    const nightlyBreakdown = [];

    for (const dateStr of stayNights) {
      const ov = overrideMap[dateStr];
      if (ov?.is_blocked) {
        return {
          statusCode: 200,
          headers: h,
          body: JSON.stringify({
            available: false,
            reason: 'blocked',
            blocked_date: dateStr,
            message: 'These dates include a booked night. Please choose different dates.',
          }),
        };
      }
      const final = guestNightlyPriceForDate({
        customPrice: ov?.custom_price,
        propertyPrice: basePrice,
        markupPercent: property.markup_percent,
        date: dateStr,
        propertyDiscount: { type: property.discount_type, value: property.discount_value },
        ranges: discountRanges,
      });
      nightlyTotal += final;
      nightlyBreakdown.push({ date: dateStr, price: final });
    }

    const cleaningFee = property.cleaning_fee || 0;
    const blendedNightlyTotal = nightlyTotal + cleaningFee;
    const blendedAvgNightly   = Math.round(blendedNightlyTotal / nights);

    const allFees = [
      ...(fees || []).map(f => ({ name: f.name, amount: f.amount, fee_type: f.fee_type })),
      ...(property.extra_fees || []).map(f => ({ name: f.name, amount: Number(f.amount), fee_type: f.type || 'flat' })),
    ];

    let feesTotal = 0;
    const feesBreakdown = [];
    allFees.forEach(f => {
      let total;
      if (f.fee_type === 'per_night') total = f.amount * nights;
      else if (f.fee_type === 'percent') total = blendedNightlyTotal * (f.amount / 100);
      else total = f.amount;
      feesTotal += total;
      feesBreakdown.push({ name: f.name, amount: f.amount, fee_type: f.fee_type, total });
    });

    const grandTotal = blendedNightlyTotal + feesTotal;

    return {
      statusCode: 200, headers: h,
      body: JSON.stringify({
        available:         true,
        nights,
        avg_nightly:       blendedAvgNightly,
        nightly_total:     Math.round(blendedNightlyTotal * 100) / 100,
        fees_total:        Math.round(feesTotal * 100) / 100,
        grand_total:       Math.round(grandTotal * 100) / 100,
        nightly_breakdown: nightlyBreakdown,
        fees_breakdown:    feesBreakdown,
      }),
    };

  } catch (e) {
    console.error('price-check error:', e.message);
    return { statusCode: 500, headers: h, body: JSON.stringify({ error: 'Could not check those dates' }) };
  }
};
