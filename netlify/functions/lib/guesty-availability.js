/**
 * Pre-checkout availability for Guesty-linked listings.
 * Uses the listing calendar and POST /quotes with ignoreCalendar=false.
 * Never logs tokens or guest personal data.
 */

const { guestyOpenApiRequest } = require('./guesty-openapi');

const UNAVAILABLE_MESSAGE = 'Those dates are no longer available. Please choose different dates.';
const CHECK_FAILED_MESSAGE = 'We could not confirm those dates are still available. Please try again in a moment.';

function dateOnly(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return null;
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function eachNight(checkIn, checkOut) {
  const nights = [];
  let cursor = dateOnly(checkIn);
  const end = dateOnly(checkOut);
  if (!cursor || !end) return nights;
  while (cursor < end) {
    nights.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return nights;
}

function calendarDays(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data?.days)) return payload.data.days;
  if (Array.isArray(payload?.days)) return payload.days;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.results)) return payload.results;
  return [];
}

function dayIsAvailable(day) {
  if (!day) return false;
  if (typeof day.allotment === 'number') return day.allotment > 0;
  const status = String(day.status || '').toLowerCase();
  return status === 'available';
}

function quoteLooksUnavailable(err) {
  const status = Number(err?.status || 0);
  if (status === 401 || status === 403) return false;
  if (status === 400 || status === 404 || status === 409 || status === 422) return true;
  const text = String(err?.message || '').toLowerCase();
  return /unavail|not available|blocked|calendar|closed/.test(text);
}

function guestsCountOf(value) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function quoteBody({ listingId, checkIn, checkOut, guestsCount, source }) {
  const count = guestsCountOf(guestsCount);
  const checkInDateLocalized = dateOnly(checkIn);
  const checkOutDateLocalized = dateOnly(checkOut);
  if (!listingId || !checkInDateLocalized || !checkOutDateLocalized) {
    const err = new Error('Guesty quote is missing listingId or YYYY-MM-DD stay dates');
    err.status = 400;
    throw err;
  }
  return {
    listingId,
    checkInDateLocalized,
    checkOutDateLocalized,
    guestsCount: count,
    numberOfGuests: {
      numberOfAdults: count,
      numberOfChildren: 0,
      numberOfInfants: 0,
    },
    source: source || 'manual',
    ignoreCalendar: false,
    ignoreTerms: false,
    ignoreBlocks: false,
  };
}

async function fetchListingCalendar(listingId, checkIn, checkOut, request) {
  const startDate = dateOnly(checkIn);
  const lastNight = addDays(dateOnly(checkOut), -1);
  const query = new URLSearchParams({
    startDate,
    endDate: lastNight,
    includeAllotment: 'true',
  });
  const { data } = await request(
    `/availability-pricing/api/calendar/listings/${encodeURIComponent(listingId)}`,
    { query },
  );
  return calendarDays(data);
}

/**
 * @returns {Promise<{ ok: true } | { ok: false, unavailable?: boolean, error: string }>}
 */
async function assertGuestyDatesAvailable(opts) {
  const request = opts.request || guestyOpenApiRequest;
  const listingId = String(opts.listingId || '').trim();
  const checkIn = dateOnly(opts.checkIn);
  const checkOut = dateOnly(opts.checkOut);
  if (!listingId || !checkIn || !checkOut || checkOut <= checkIn) {
    return { ok: false, error: CHECK_FAILED_MESSAGE };
  }

  try {
    const days = await fetchListingCalendar(listingId, checkIn, checkOut, request);
    const byDate = new Map(days.map((d) => [dateOnly(d.date), d]));
    for (const night of eachNight(checkIn, checkOut)) {
      if (!dayIsAvailable(byDate.get(night))) {
        return { ok: false, unavailable: true, error: UNAVAILABLE_MESSAGE };
      }
    }
  } catch (err) {
    if (quoteLooksUnavailable(err) && err.status !== 404) {
      return { ok: false, unavailable: true, error: UNAVAILABLE_MESSAGE };
    }
    return { ok: false, error: CHECK_FAILED_MESSAGE };
  }

  try {
    await request('/quotes', {
      method: 'POST',
      body: quoteBody({
        listingId,
        checkIn,
        checkOut,
        guestsCount: opts.guestsCount,
        source: opts.source || 'manual',
      }),
    });
    return { ok: true };
  } catch (err) {
    if (quoteLooksUnavailable(err)) {
      return { ok: false, unavailable: true, error: UNAVAILABLE_MESSAGE };
    }
    return { ok: false, error: CHECK_FAILED_MESSAGE };
  }
}

module.exports = {
  UNAVAILABLE_MESSAGE,
  CHECK_FAILED_MESSAGE,
  dateOnly,
  eachNight,
  dayIsAvailable,
  quoteBody,
  quoteLooksUnavailable,
  assertGuestyDatesAvailable,
};
