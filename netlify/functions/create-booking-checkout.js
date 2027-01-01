/**
 * Bonsai Stays — Create Booking Checkout
 * POST { guest_name, guest_email, guest_phone, property_id, check_in, check_out,
 *         num_guests, special_requests, extras, member_id, points_redeemed }
 *
 * Validates inputs, inserts booking as pending_payment, creates a Stripe Checkout
 * Session, and returns { url, booking_id } for client redirect.
 *
 * Required env vars:
 *   STRIPE_SECRET_KEY     — Stripe secret key
 *   SUPABASE_URL          — Supabase project URL
 *   SUPABASE_SERVICE_KEY  — Supabase service role key (bypasses RLS)
 */

const guestyAvailability = require('./lib/guesty-availability');
const { guestNightlyPriceForDate } = require('./lib/guesty-price');
const { dateOnly, eachNight, bookingNightDates } = require('./lib/stay-dates');
const affiliateRules = require('./lib/affiliate');
const affiliateStore = require('./lib/affiliate-store');
const { createClient } = require('@supabase/supabase-js');

const REDEEM_RATE = { Classic: 100, Black: 100, Gold: 90, Platinum: 75 };

function getStripe() {
  return require('stripe')(process.env.STRIPE_SECRET_KEY);
}

exports.handler = async (event) => {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST')
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  const {
    guest_name, guest_email, guest_phone,
    property_id, check_in, check_out,
    num_guests, special_requests, extras,
    member_id, points_redeemed, affiliate_code,
  } = body;

  if (!guest_name || !guest_email || !property_id || !check_in || !check_out) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing required fields' }) };
  }

  const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';
  const SB_KEY = process.env.SUPABASE_SERVICE_KEY;

  if (!SB_KEY) return { statusCode: 500, headers, body: JSON.stringify({ error: 'Server configuration error' }) };
  if (!process.env.STRIPE_SECRET_KEY)
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Payment system not configured' }) };

  const sbHeaders = {
    apikey:        SB_KEY,
    Authorization: `Bearer ${SB_KEY}`,
    'Content-Type': 'application/json',
  };

  try {
    // 1. Look up property
    const propRes = await fetch(
      `${SB_URL}/rest/v1/properties?id=eq.${encodeURIComponent(property_id)}&select=id,name,price,markup_percent,discount_type,discount_value,guesty_listing_id&limit=1`,
      { headers: sbHeaders }
    );
    let props = await propRes.json();
    if (!Array.isArray(props) || props.length === 0) {
      const fallbackRes = await fetch(
        `${SB_URL}/rest/v1/properties?id=eq.${encodeURIComponent(property_id)}&select=id,name,price,markup_percent,guesty_listing_id&limit=1`,
        { headers: sbHeaders }
      );
      props = await fallbackRes.json();
    }
    if (!Array.isArray(props) || props.length === 0)
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Property not found' }) };

    const property = props[0];
    if (!property.price || property.price <= 0)
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Pricing is not yet available for this property. Please contact us to arrange your booking.' }),
      };

    // 2. Calculate nights (check-out exclusive)
    const stayNights = eachNight(check_in, check_out);
    const nights = stayNights.length;
    if (nights < 1)
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Check-out must be after check-in' }) };

    // 3. Load per-date overrides, booked stay nights, and active fees
    const [overridesRes, feesRes, discountRes, bookingsRes] = await Promise.all([
      fetch(`${SB_URL}/rest/v1/property_calendar_overrides?property_id=eq.${property_id}&date=gte.${check_in}&date=lt.${check_out}&select=date,is_blocked,custom_price`, { headers: sbHeaders }),
      fetch(`${SB_URL}/rest/v1/property_fees?property_id=eq.${property_id}&is_active=eq.true&select=name,amount,fee_type`, { headers: sbHeaders }),
      fetch(`${SB_URL}/rest/v1/property_discount_ranges?property_id=eq.${property_id}&start_date=lte.${check_out}&end_date=gte.${check_in}&select=start_date,end_date,discount_type,discount_value,updated_at,created_at`, { headers: sbHeaders }),
      fetch(`${SB_URL}/rest/v1/bookings?property_id=eq.${property_id}&check_out=gte.${check_in}&check_in=lt.${check_out}&select=check_in,check_out,status`, { headers: sbHeaders }),
    ]);
    const overrideRows = await overridesRes.json();
    const feeRows      = await feesRes.json();
    const discountRows = await discountRes.json();
    const bookingRows  = await bookingsRes.json();
    const discountRanges = Array.isArray(discountRows) ? discountRows : [];

    const overrideMap = {};
    (Array.isArray(overrideRows) ? overrideRows : []).forEach(o => { overrideMap[dateOnly(o.date)] = o; });

    const bookedNights = new Set();
    (Array.isArray(bookingRows) ? bookingRows : []).forEach((booking) => {
      const status = String(booking.status || '').toLowerCase();
      if (status === 'cancelled' || status === 'canceled') return;
      bookingNightDates(booking.check_in, booking.check_out).forEach((night) => bookedNights.add(night));
    });

    // 4. Calculate nightly total with markup, discounts, and per-date custom prices
    let nightlyTotal = 0;

    for (const dateStr of stayNights) {
      const ov = overrideMap[dateStr];
      if (ov?.is_blocked || bookedNights.has(dateStr))
        return { statusCode: 400, headers, body: JSON.stringify({ error: `The date ${dateStr} is not available. Please choose different dates.` }) };
      nightlyTotal += guestNightlyPriceForDate({
        customPrice: ov?.custom_price,
        propertyPrice: property.price,
        markupPercent: property.markup_percent,
        date: dateStr,
        propertyDiscount: { type: property.discount_type, value: property.discount_value },
        ranges: discountRanges,
      });
    }

    // 5. Add fees
    let feesTotal    = 0;
    const feesDetail = [];
    (Array.isArray(feeRows) ? feeRows : []).forEach(f => {
      const total = f.fee_type === 'per_night' ? f.amount * nights : f.amount;
      feesTotal += total;
      feesDetail.push(`${f.name}: $${total.toFixed(0)}`);
    });

    let totalCents = Math.round((nightlyTotal + feesTotal) * 100);

    // 3. Server-side points discount (re-verify member's actual balance and tier)
    let pointsDiscount = 0;
    const ptsToRedeem = parseInt(points_redeemed) || 0;

    if (member_id && ptsToRedeem > 0) {
      const memRes = await fetch(
        `${SB_URL}/rest/v1/members?id=eq.${encodeURIComponent(member_id)}&select=points,tier&limit=1`,
        { headers: sbHeaders }
      );
      const members = await memRes.json();
      if (Array.isArray(members) && members.length > 0) {
        const memberTier   = members[0].tier   || 'Black';
        const memberPoints = members[0].points || 0;
        const actualPts    = Math.min(ptsToRedeem, memberPoints); // can't redeem more than balance
        const rate         = REDEEM_RATE[memberTier] || 100;
        pointsDiscount     = Math.floor((actualPts / rate) * 100); // cents
      }
    }

    // Affiliate 10% does not stack with Bon Voyage points or a coupon.
    // The single largest discount applies. Property nightly discounts are already in totalCents.
    let affiliateRow = null;
    if (affiliate_code) {
      try {
        const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });
        affiliateRow = await affiliateStore.findActiveAffiliate(sb, affiliate_code);
        if (affiliateRow && String(affiliateRow.email || '').toLowerCase() === guest_email.toLowerCase()) {
          affiliateRow = null;
        }
      } catch (e) {
        console.warn('affiliate lookup skipped:', e.message);
      }
    }
    const choice = affiliateRules.chooseDiscount({
      baseCents: totalCents,
      affiliatePercent: affiliateRow ? affiliateRules.AFFILIATE_PERCENT : 0,
      pointsCents: pointsDiscount,
      couponPercent: 0,
    });
    const appliedPoints = choice.winner === 'points' ? ptsToRedeem : 0;
    const finalCents = Math.max(totalCents - choice.discountCents, 100); // Stripe min $1.00

    // Guesty-linked homes: re-check live availability before taking payment.
    if (property.guesty_listing_id) {
      const availability = await guestyAvailability.assertGuestyDatesAvailable({
        listingId: property.guesty_listing_id,
        checkIn: check_in,
        checkOut: check_out,
        guestsCount: num_guests,
      });
      if (!availability.ok) {
        return {
          statusCode: availability.unavailable ? 409 : 503,
          headers,
          body: JSON.stringify({ error: availability.error }),
        };
      }
    }

    // 4. Insert booking as pending_payment (service key bypasses RLS)
    const bookingPayload = {
      guest_name,
      guest_email:      guest_email.toLowerCase(),
      guest_phone:      guest_phone || null,
      property_id,
      check_in:         check_in  + 'T15:00:00',
      check_out:        check_out + 'T11:00:00',
      num_guests:       parseInt(num_guests) || 1,
      special_requests: special_requests || null,
      extras:           Array.isArray(extras) ? extras : [],
      status:           'pending_payment',
      member_id:        member_id || null,
      points_redeemed:  appliedPoints,
      amount_paid_cents: finalCents,
      currency:         'CAD',
      source:           'portal',
    };

    let insertRes = await fetch(`${SB_URL}/rest/v1/bookings`, {
      method:  'POST',
      headers: { ...sbHeaders, Prefer: 'return=representation' },
      body:    JSON.stringify(bookingPayload),
    });

    let insertText = await insertRes.text();
    if (!insertRes.ok && /amount_paid_cents|stripe_checkout_session_id|source/i.test(insertText)) {
      const fallbackPayload = { ...bookingPayload };
      delete fallbackPayload.amount_paid_cents;
      delete fallbackPayload.currency;
      delete fallbackPayload.source;
      insertRes = await fetch(`${SB_URL}/rest/v1/bookings`, {
        method:  'POST',
        headers: { ...sbHeaders, Prefer: 'return=representation' },
        body:    JSON.stringify(fallbackPayload),
      });
      insertText = await insertRes.text();
    }
    if (!insertRes.ok) throw new Error('Booking save failed: ' + insertText.slice(0, 300));

    let inserted;
    try { inserted = JSON.parse(insertText); }
    catch { throw new Error('Unexpected response from booking save: ' + insertText.slice(0, 200)); }

    const bookingId = Array.isArray(inserted) ? inserted[0]?.id : inserted?.id;
    if (!bookingId) throw new Error('No booking ID returned — check Supabase bookings table schema');

    // 5. Create Stripe Checkout Session
    const baseUrl = 'https://bonsaistays.com/guests/book.html';
    const nightLabel  = `${nights} night${nights !== 1 ? 's' : ''}`;
    const dateRange   = `${check_in} → ${check_out}`;
    const feesNote    = feesDetail.length ? ` · Fees: ${feesDetail.join(', ')}` : '';
    const pointsNote  = appliedPoints > 0 ? ` · ${appliedPoints.toLocaleString()} Bon Voyage points applied` : '';
    const affiliateNote = choice.affiliateApplied ? ' · Affiliate code ' + affiliateRow.code : '';

    const session = await getStripe().checkout.sessions.create({
      mode:                 'payment',
      payment_method_types: ['card'],
      customer_email:       guest_email,
      line_items: [{
        quantity: 1,
        price_data: {
          currency:     'cad',
          unit_amount:  finalCents,
          product_data: {
            name:        `${property.name} — ${nightLabel}`,
            description: dateRange + feesNote + pointsNote + affiliateNote,
          },
        },
      }],
      success_url: `${baseUrl}?success=1&booking_id=${bookingId}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url:  `${baseUrl}?cancelled=1&booking_id=${bookingId}`,
      metadata:    {
        booking_id: bookingId,
        source: 'bonsai_booking',
        affiliate_applied: choice.affiliateApplied ? '1' : '0',
        affiliate_id: choice.affiliateApplied ? affiliateRow.id : '',
        affiliate_code: choice.affiliateApplied ? affiliateRow.code : '',
        affiliate_net_cents: choice.affiliateApplied ? String(finalCents) : '',
      },
    });

    const chargedCents = Number(session.amount_total);
    const paidPatch = { stripe_checkout_session_id: session.id };
    if (Number.isFinite(chargedCents) && chargedCents > 0) {
      paidPatch.amount_paid_cents = chargedCents;
    } else {
      paidPatch.amount_paid_cents = finalCents;
    }

    await fetch(`${SB_URL}/rest/v1/bookings?id=eq.${encodeURIComponent(bookingId)}`, {
      method:  'PATCH',
      headers: { ...sbHeaders, Prefer: 'return=minimal' },
      body:    JSON.stringify(paidPatch),
    }).catch(() => {});

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ url: session.url, booking_id: bookingId }),
    };

  } catch (e) {
    console.error('create-booking-checkout error:', e.message);
    return { statusCode: 500, headers, body: JSON.stringify({ error: e.message }) };
  }
};
