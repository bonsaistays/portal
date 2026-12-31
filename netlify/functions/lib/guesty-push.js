/**
 * Push a paid portal booking into Guesty as a confirmed reservation.
 * Idempotent: reuses guesty_reservation_id / originId and recorded payments.
 * Never logs tokens or guest personal data.
 */

const { guestyOpenApiRequest } = require('./guesty-openapi');
const { quoteBody, dateOnly } = require('./guesty-availability');
const { reservationIdOf } = require('./guesty-map');

const SOURCE_PRIMARY = process.env.GUESTY_RESERVATION_SOURCE || 'Bonsai Direct';
const SOURCE_FALLBACK = 'manual';
const MAX_ATTEMPTS_BEFORE_ALERT = 5;
const STALE_IN_PROGRESS_MS = 10 * 60 * 1000;

function money(n) {
  return Math.round(Number(n) * 100) / 100;
}

function splitName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: 'Guest', lastName: 'Guest' };
  if (parts.length === 1) return { firstName: parts[0], lastName: parts[0] };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

function backoffMs(attempts) {
  const n = Math.max(1, Number(attempts) || 1);
  return Math.min(60, 2 ** (n - 1)) * 60 * 1000;
}

function paidDollars(booking, session) {
  if (booking?.amount_paid_cents != null && Number(booking.amount_paid_cents) > 0) {
    return money(Number(booking.amount_paid_cents) / 100);
  }
  if (session?.amount_total != null && Number(session.amount_total) > 0) {
    return money(Number(session.amount_total) / 100);
  }
  return null;
}

function folioTotal(folio) {
  const items = folio?.invoiceItems || [];
  return money(items.reduce((sum, item) => sum + Number(item.totalPrice || 0), 0));
}

function accommodationTotal(folio) {
  const items = folio?.invoiceItems || [];
  const af = items.filter((item) => item.normalType === 'AF' || item.normalType === 'AFA');
  if (!af.length) return folioTotal(folio);
  return money(af.reduce((sum, item) => sum + Number(item.totalPrice || 0), 0));
}

function recordedPaymentExists(paymentsPayload, bookingId) {
  const rows = paymentsPayload?.payments
    || paymentsPayload?.results
    || paymentsPayload?.data
    || (Array.isArray(paymentsPayload) ? paymentsPayload : []);
  const needle = `portal:${bookingId}`;
  return rows.some((p) => String(p.note || '').includes(needle) && String(p.status || '').toUpperCase() !== 'CANCELLED');
}

async function loadFolio(request, reservationId) {
  const query = new URLSearchParams({
    reservationIds: reservationId,
    fields: 'normalType,totalPrice',
  });
  const { data } = await request('/guest-folio/invoice-items', { query });
  const results = data?.results || [];
  return results[0] || { invoiceItems: [], currency: 'CAD' };
}

function sourceRejected(err) {
  const text = `${err?.message || ''} ${err?.detail || ''}`.toLowerCase();
  if (/source/.test(text)) return true;
  return err?.status === 400 || err?.status === 422;
}

async function postQuote(request, booking, listingId, source) {
  const { data } = await request('/quotes', {
    method: 'POST',
    body: quoteBody({
      listingId,
      checkIn: booking.check_in,
      checkOut: booking.check_out,
      guestsCount: booking.num_guests || booking.guests,
      source,
    }),
  });
  return { quote: data, source };
}

async function createQuote(request, booking, listingId) {
  try {
    return await postQuote(request, booking, listingId, SOURCE_PRIMARY);
  } catch (err) {
    if (SOURCE_PRIMARY !== SOURCE_FALLBACK && sourceRejected(err)) {
      return postQuote(request, booking, listingId, SOURCE_FALLBACK);
    }
    throw err;
  }
}

function formatPushError(err) {
  const detail = err?.detail ? String(err.detail) : '';
  const base = String(err?.message || 'Guesty push failed');
  const combined = detail && !base.includes(detail) ? `${base}: ${detail}` : base;
  return combined
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, '[redacted]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .slice(0, 400);
}

function quoteIdOf(quote) {
  return quote?._id || quote?.id || quote?.quoteId || null;
}

function ratePlanIdOf(quote) {
  const plans = quote?.rates?.ratePlans || quote?.ratePlans || [];
  const applicable = plans.find((p) => p?.notApplicable?.closed !== true && (p?.ratePlan?._id || p?.ratePlanId));
  return applicable?.ratePlan?._id || applicable?.ratePlanId || plans[0]?.ratePlan?._id || null;
}

async function createGuest(request, booking) {
  const { firstName, lastName } = splitName(booking.guest_name);
  const body = {
    firstName,
    lastName,
    email: booking.guest_email || undefined,
    phone: booking.guest_phone || undefined,
    contactType: 'guest',
  };
  const { data } = await request('/guests-crud', { method: 'POST', body });
  return data?._id || data?.id || data?.guestId || null;
}

async function findReservationByOrigin(request, booking, listingId) {
  try {
    const query = new URLSearchParams();
    query.set('limit', '20');
    query.set('filter[listingId]', listingId);
    query.set('filter[originId]', booking.id);
    const { data } = await request('/reservations-reports/reservations/search', { query });
    const page = data?.results || data?.data || [];
    return page.find((r) => String(r.originId || r.origin_id || '') === String(booking.id)) || null;
  } catch {
    return null;
  }
}

async function saveReservationLink(sb, bookingId, reservationId, confirmationCode) {
  const patch = {
    guesty_reservation_id: reservationId,
  };
  if (confirmationCode) {
    patch.confirmation_code = confirmationCode;
    patch.airbnb_confirmation = confirmationCode;
  }
  const { error } = await sb.from('bookings').update(patch).eq('id', bookingId);
  if (error) throw new Error('Could not save Guesty reservation id');
}

async function adjustAccommodation(request, reservationId, paid) {
  let folio = await loadFolio(request, reservationId);
  for (let pass = 0; pass < 2; pass++) {
    const currentTotal = folioTotal(folio);
    const currentAf = accommodationTotal(folio);
    const delta = money(paid - currentTotal);
    if (Math.abs(delta) < 0.01) return folio;
    const { data } = await request('/price-adjustments/manual-total-amount', {
      method: 'POST',
      body: {
        reservationId,
        priceAdjustments: [{
          amount: delta,
          normalType: 'AF',
          description: 'Match Bonsai Direct amount paid (CAD, including markup and fees)',
        }],
      },
    });
    folio = data?.invoiceItems ? data : await loadFolio(request, reservationId);
    if (Math.abs(folioTotal(folio) - paid) < 0.01) return folio;
    if (Math.abs(accommodationTotal(folio) - paid) < 0.01 && Math.abs(currentAf - paid) >= 0.01) {
      // Accommodation now matches the paid amount; folio total may still include taxes.
    }
  }
  return folio;
}

async function recordExternalPayment(request, reservationId, booking, paid, confirmationCode) {
  const query = new URLSearchParams({ reservationId });
  let payments = null;
  try {
    const listed = await request('/payments', { query });
    payments = listed.data;
  } catch (err) {
    if (err.status !== 404) throw err;
  }
  if (recordedPaymentExists(payments, booking.id)) return { skipped: true };

  const body = {
    reservationId,
    amount: paid,
    paymentMethod: { method: 'CREDIT' },
    note: `Collected via Stripe Checkout portal:${booking.id}`,
  };
  if (confirmationCode) body.confirmationCode = confirmationCode;

  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      await request('/payments/record', { method: 'POST', body });
      return { recorded: true };
    } catch (err) {
      if (err.status !== 503 || attempt === 4) throw err;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
  return { recorded: false };
}

async function markPush(sb, bookingId, patch) {
  const { error } = await sb.from('bookings').update(patch).eq('id', bookingId);
  if (error) throw new Error('Could not update Guesty push status');
}

function claimable(booking, now) {
  const status = booking.guesty_push_status;
  if (booking.guesty_reservation_id && status === 'pushed') return false;
  if (status === 'skipped') return false;
  if (status === 'in_progress') {
    const started = Date.parse(booking.guesty_push_next_retry_at || booking.created_at || 0);
    if (Number.isFinite(started) && now - started < STALE_IN_PROGRESS_MS) return false;
  }
  if (booking.guesty_push_next_retry_at) {
    const next = Date.parse(booking.guesty_push_next_retry_at);
    if (Number.isFinite(next) && next > now && status !== 'pending') return false;
  }
  return ['confirmed', 'upcoming', 'active'].includes(String(booking.status || ''))
    || booking.status === 'confirmed';
}

/**
 * @param {object} opts
 * @param {object} opts.sb supabase client
 * @param {string} opts.bookingId
 * @param {object} [opts.session]
 * @param {Function} [opts.request]
 * @param {Function} [opts.alert]
 * @param {number} [opts.now]
 */
async function pushPaidBookingToGuesty(opts) {
  const sb = opts.sb;
  const request = opts.request || guestyOpenApiRequest;
  const now = opts.now || Date.now();
  const bookingId = opts.bookingId;

  const { data: booking, error } = await sb.from('bookings').select('*').eq('id', bookingId).maybeSingle();
  if (error || !booking) throw new Error('Booking not found for Guesty push');

  const { data: property } = await sb
    .from('properties')
    .select('id, name, guesty_listing_id')
    .eq('id', booking.property_id)
    .maybeSingle();

  const listingId = property?.guesty_listing_id ? String(property.guesty_listing_id).trim() : '';
  if (!listingId) {
    await markPush(sb, bookingId, {
      guesty_push_status: 'skipped',
      guesty_push_error: null,
    });
    return { skipped: true, reason: 'not_linked' };
  }

  if (booking.guesty_push_status === 'pushed' && booking.guesty_reservation_id) {
    return { ok: true, already: true, reservationId: booking.guesty_reservation_id };
  }

  if (!claimable(booking, now) && booking.guesty_push_status === 'in_progress') {
    return { skipped: true, reason: 'in_progress' };
  }

  const attempts = Number(booking.guesty_push_attempts || 0) + 1;
  await markPush(sb, bookingId, {
    guesty_push_status: 'in_progress',
    guesty_push_attempts: attempts,
    guesty_push_error: null,
    guesty_push_next_retry_at: new Date(now).toISOString(),
  });

  try {
    const paid = paidDollars(booking, opts.session);
    if (paid == null || paid < 1) throw new Error('Paid amount is missing');

    let reservationId = booking.guesty_reservation_id || null;
    let confirmationCode = booking.confirmation_code || null;

    if (!reservationId) {
      const existing = await findReservationByOrigin(request, booking, listingId);
      if (existing) {
        reservationId = reservationIdOf(existing);
        confirmationCode = existing.confirmationCode || confirmationCode;
      }
    }

    if (!reservationId) {
      const { quote } = await createQuote(request, booking, listingId);
      const quoteId = quoteIdOf(quote);
      if (!quoteId) throw new Error('Guesty quote returned no id');

      let guestId = null;
      try {
        guestId = await createGuest(request, booking);
      } catch {
        guestId = null;
      }

      const createBody = {
        quoteId,
        status: 'confirmed',
        reservedUntil: -1,
        ignoreCalendar: false,
        ignoreTerms: false,
        ignoreBlocks: false,
        origin: 'Bonsai Direct',
        originId: String(booking.id).slice(0, 50),
      };
      const ratePlanId = ratePlanIdOf(quote);
      if (ratePlanId) createBody.ratePlanId = ratePlanId;
      if (guestId) createBody.guestId = guestId;
      else {
        const { firstName, lastName } = splitName(booking.guest_name);
        createBody.guest = {
          firstName,
          lastName,
          email: booking.guest_email,
          phones: booking.guest_phone ? [booking.guest_phone] : ['+10000000000'],
        };
      }

      const created = await request('/reservations-v3/quote', { method: 'POST', body: createBody });
      reservationId = created.data?.reservationId || created.data?._id || created.data?.id;
      confirmationCode = created.data?.confirmationCode || confirmationCode;
      if (!reservationId) throw new Error('Guesty reservation create returned no id');
    }

    await saveReservationLink(sb, bookingId, reservationId, confirmationCode);

    await adjustAccommodation(request, reservationId, paid);
    await recordExternalPayment(request, reservationId, booking, paid, confirmationCode);

    await markPush(sb, bookingId, {
      guesty_push_status: 'pushed',
      guesty_push_error: null,
      guesty_pushed_at: new Date(now).toISOString(),
      guesty_push_next_retry_at: null,
      confirmation_code: confirmationCode || booking.confirmation_code || null,
    });

    return { ok: true, reservationId, confirmationCode };
  } catch (err) {
    const message = formatPushError(err);
    const nextRetry = new Date(now + backoffMs(attempts)).toISOString();
    const shouldAlert = attempts >= MAX_ATTEMPTS_BEFORE_ALERT && !booking.guesty_push_alerted_at;
    await markPush(sb, bookingId, {
      guesty_push_status: shouldAlert ? 'alerted' : 'failed',
      guesty_push_error: message,
      guesty_push_next_retry_at: nextRetry,
      guesty_push_alerted_at: shouldAlert ? new Date(now).toISOString() : booking.guesty_push_alerted_at || null,
    });
    if (shouldAlert && typeof opts.alert === 'function') {
      await opts.alert({ booking, property, error: message, attempts });
    }
    const wrapped = new Error(message);
    wrapped.status = err.status;
    throw wrapped;
  }
}

async function enqueueGuestyPush(sb, booking, property) {
  if (!property?.guesty_listing_id) return { skipped: true };
  if (booking.guesty_push_status === 'pushed' && booking.guesty_reservation_id) {
    return { already: true };
  }
  if (!booking.guesty_push_status || booking.guesty_push_status === 'skipped') {
    await markPush(sb, booking.id, {
      guesty_push_status: 'pending',
      guesty_push_error: null,
    });
  }
  return { pending: true };
}

function siteUrl() {
  return (process.env.URL || process.env.SITE_URL || 'https://bonsaistays.com').replace(/\/$/, '');
}

async function triggerGuestyPushBackground(bookingId) {
  const secret = process.env.WEBHOOK_SECRET || process.env.GUESTY_PUSH_SECRET || '';
  if (!secret) {
    console.warn('Guesty push trigger skipped: missing webhook secret');
    return;
  }
  const url = `${siteUrl()}/.netlify/functions/guesty-push-booking-background`;
  try {
    await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-webhook-secret': secret,
      },
      body: JSON.stringify({ booking_id: bookingId }),
    });
  } catch (err) {
    console.warn('Guesty push trigger skipped:', err.message);
  }
}

module.exports = {
  SOURCE_PRIMARY,
  SOURCE_FALLBACK,
  MAX_ATTEMPTS_BEFORE_ALERT,
  money,
  splitName,
  backoffMs,
  paidDollars,
  folioTotal,
  accommodationTotal,
  recordedPaymentExists,
  sourceRejected,
  formatPushError,
  createQuote,
  claimable,
  pushPaidBookingToGuesty,
  enqueueGuestyPush,
  triggerGuestyPushBackground,
};
