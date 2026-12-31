/**
 * Guesty nightly price mapping and portal markup math.
 * Uses Guesty's own calendar price only — never a channel-marked-up rate.
 */

const CHANNEL_PRICE_KEYS = [
  'airbnbPrice',
  'airbnb_price',
  'vrboPrice',
  'vrbo_price',
  'channelPrice',
  'channel_price',
  'bookingComPrice',
  'homeawayPrice',
];

function dateOnly(value) {
  if (!value) return null;
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function todayUtc(now) {
  return (now || new Date()).toISOString().slice(0, 10);
}

function defaultSyncWindow(now) {
  const start = todayUtc(now);
  return { startDate: start, endDate: addDays(start, 365) };
}

function clampDateRange(startDate, endDate, now) {
  const window = defaultSyncWindow(now);
  let start = dateOnly(startDate) || window.startDate;
  let end = dateOnly(endDate) || window.endDate;
  if (end < start) {
    const swap = start;
    start = end;
    end = swap;
  }
  const maxEnd = addDays(start, 366);
  if (end > maxEnd) end = maxEnd;
  return { startDate: start, endDate: end };
}

function finitePrice(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

/**
 * Read Guesty's listing calendar nightly price.
 * Ignores Airbnb / VRBO / other channel amounts even if present on the day.
 */
function guestyNightlyPrice(day) {
  if (!day || typeof day !== 'object') return null;
  for (const key of CHANNEL_PRICE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(day, key)) {
      // Channel fields may exist; they are never used as the portal base.
    }
  }
  const direct = finitePrice(day.price);
  if (direct != null) return direct;
  if (day.prices && typeof day.prices === 'object') {
    const nested = finitePrice(day.prices.basePrice ?? day.prices.price);
    if (nested != null) return nested;
  }
  return finitePrice(day.basePrice);
}

function calendarDaysFromResponse(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.days)) return data.days;
  if (Array.isArray(data.data?.days)) return data.data.days;
  if (Array.isArray(data.calendar)) return data.calendar;
  if (Array.isArray(data.days?.calendar)) return data.days.calendar;
  if (Array.isArray(data.data?.days?.calendar)) return data.data.days.calendar;
  if (Array.isArray(data.results)) return data.results;
  return [];
}

function mapCalendarDays(data) {
  const days = calendarDaysFromResponse(data);
  const mapped = [];
  for (const day of days) {
    const date = dateOnly(day?.date);
    const price = guestyNightlyPrice(day);
    if (!date || price == null) continue;
    mapped.push({ date, price });
  }
  return mapped;
}

function markupMultiplier(markupPercent) {
  const pct = Number(markupPercent);
  if (!Number.isFinite(pct) || pct === 0) return 1;
  return 1 + pct / 100;
}

function guestNightlyPrice(baseOrCustom, markupPercent) {
  const rate = finitePrice(baseOrCustom);
  if (rate == null) return 0;
  return Math.round(rate * markupMultiplier(markupPercent) * 100) / 100;
}

function isManualPriceOverride(row) {
  if (!row) return false;
  if (row.source === 'guesty') return false;
  if (row.source === 'manual' && row.custom_price != null) return true;
  return row.custom_price != null && row.source !== 'guesty';
}

/**
 * Plan an idempotent upsert for one Guesty night.
 * Preserves block/note. Leaves a manual custom_price in place.
 */
function planPriceUpsert({ propertyId, date, guestyPrice, existing, nowIso }) {
  if (!propertyId || !date || guestyPrice == null) {
    return { action: 'skip', reason: 'incomplete', row: null };
  }

  if (isManualPriceOverride(existing)) {
    return { action: 'skip', reason: 'manual_override', row: null };
  }

  const nextPrice = finitePrice(guestyPrice);
  const samePrice = existing && finitePrice(existing.custom_price) === nextPrice;
  const sameSource = existing && existing.source === 'guesty';
  if (samePrice && sameSource) {
    return { action: 'skip', reason: 'unchanged', row: null };
  }

  return {
    action: 'upsert',
    row: {
      property_id: propertyId,
      date,
      custom_price: nextPrice,
      source: 'guesty',
      is_blocked: Boolean(existing?.is_blocked),
      note: existing?.note || null,
      updated_at: nowIso || new Date().toISOString(),
    },
  };
}

function parseCalendarWebhook(payload) {
  const body = payload && typeof payload === 'object' ? payload : {};
  const eventType = body.event || body.type || '';
  const listingFromDays = Array.isArray(body.calendar)
    ? body.calendar.map((d) => d?.listingId).find(Boolean)
    : null;
  const listingId = body.listingId
    || body.listing?._id
    || body.listing?.id
    || listingFromDays
    || null;

  let startDate = dateOnly(body.dateRange?.start || body.startDate || body.from);
  let endDate = dateOnly(body.dateRange?.end || body.endDate || body.to);

  if ((!startDate || !endDate) && Array.isArray(body.calendar) && body.calendar.length) {
    const dates = body.calendar.map((d) => dateOnly(d?.date)).filter(Boolean).sort();
    startDate = startDate || dates[0] || null;
    endDate = endDate || dates[dates.length - 1] || null;
  }

  const handled = eventType === 'calendar.updated.v2'
    || eventType === 'listing.calendar.updated'
    || (!eventType && Boolean(listingId) && Boolean(body.dateRange || body.calendar));

  return {
    handled,
    eventType: eventType || (body.dateRange ? 'calendar.updated.v2' : (body.calendar ? 'listing.calendar.updated' : '')),
    listingId,
    startDate,
    endDate,
  };
}

module.exports = {
  CHANNEL_PRICE_KEYS,
  dateOnly,
  addDays,
  todayUtc,
  defaultSyncWindow,
  clampDateRange,
  finitePrice,
  guestyNightlyPrice,
  calendarDaysFromResponse,
  mapCalendarDays,
  markupMultiplier,
  guestNightlyPrice,
  isManualPriceOverride,
  planPriceUpsert,
  parseCalendarWebhook,
};
