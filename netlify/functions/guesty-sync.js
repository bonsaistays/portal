/**
 * Guesty Sync — Bonsai Stays
 * Listing, availability, and pricing use the Guesty Open API client
 * (GUESTY_OPENAPI_CLIENT_ID / GUESTY_OPENAPI_CLIENT_SECRET).
 * Reservation upserts use the shared mapper/matcher.
 *
 * Booking Engine keys GUESTY_CLIENT_ID / GUESTY_CLIENT_SECRET are unused here.
 */

const { requireAdminOrService } = require('./lib/admin-auth');
const { guestyOpenApiRequest } = require('./lib/guesty-openapi');
const { runGuestyReservationSync } = require('./lib/guesty-sync-run');

function listingMinNights(data) {
  const raw = data?.terms?.minNights ?? data?.minNights ?? data?.prices?.minNights ?? null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function syncListing(listingId) {
  const { data } = await guestyOpenApiRequest(`/listings/${listingId}`);
  return {
    title: data.title || data.nickname || '',
    description: data.publicDescription?.summary || '',
    bedrooms: data.bedrooms ?? null,
    bathrooms: data.bathrooms ?? null,
    guests: data.accommodates ?? null,
    price: data.prices?.basePrice ?? null,
    currency: data.prices?.currency || 'CAD',
    address: data.address?.full || '',
    thumbnail: data.pictures?.[0]?.original || '',
    minNights: listingMinNights(data),
  };
}

async function syncAvailability(listingId) {
  const from = new Date().toISOString().split('T')[0];
  const toDate = new Date();
  toDate.setFullYear(toDate.getFullYear() + 1);
  const to = toDate.toISOString().split('T')[0];

  const [{ data }, listing] = await Promise.all([
    guestyOpenApiRequest(`/listings/${listingId}/calendar?from=${from}&to=${to}`),
    syncListing(listingId).catch(() => null),
  ]);
  const days = Array.isArray(data) ? data : (data.results || data.days || data.data || []);
  const blockedDates = days
    .filter((d) => d.status && d.status !== 'available')
    .map((d) => d.date);

  const prices = {};
  days.forEach((d) => {
    if (d.date && d.price != null) prices[d.date] = d.price;
  });

  const dayMin = days
    .map((d) => Number(d.minNights ?? d.min_nights))
    .filter((n) => Number.isFinite(n) && n > 0);
  const minNights = listing?.minNights || (dayMin.length ? Math.max(...dayMin) : null);

  return { from, to, blockedDates, prices, minNights };
}

async function syncPricing(listingId) {
  const availability = await syncAvailability(listingId);
  return { from: availability.from, to: availability.to, prices: availability.prices };
}

exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Content-Type': 'application/json',
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) }; }

  const { action = 'full', listingId, propertyId } = body;

  if (action !== 'availability') {
    const auth = await requireAdminOrService(event);
    if (!auth.ok) return { ...auth.response, headers: { ...headers, ...(auth.response.headers || {}) } };
  }

  if (!listingId && action !== 'reservations') {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'listingId is required' }) };
  }

  if (action === 'reservations' && !listingId) {
    try {
      const reservations = await runGuestyReservationSync({ dryRun: false });
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true, reservations }) };
    } catch (e) {
      console.error('Guesty reservation sync error:', e.status || '');
      return { statusCode: 500, headers, body: JSON.stringify({ error: 'Guesty sync failed' }) };
    }
  }

  try {
    const result = {};

    if (action === 'listing' || action === 'full') {
      result.listing = await syncListing(listingId);
    }

    if (action === 'availability' || action === 'full') {
      result.availability = await syncAvailability(listingId);
    }

    if (action === 'pricing' || action === 'full') {
      if (!result.availability) {
        result.pricing = await syncPricing(listingId);
      } else {
        result.pricing = { from: result.availability.from, to: result.availability.to, prices: result.availability.prices };
      }
    }

    if ((action === 'reservations' || action === 'full') && (propertyId || listingId || action === 'reservations')) {
      result.reservations = await runGuestyReservationSync({
        dryRun: false,
        listingId: listingId || null,
      });
    }

    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, ...result }) };
  } catch (e) {
    console.error('Guesty sync error:', e.status || '');
    return {
      statusCode: e.status && e.status >= 400 ? e.status : 500,
      headers,
      body: JSON.stringify({ error: 'Guesty sync failed' }),
    };
  }
};
