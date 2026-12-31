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

const GUESTY_BLOCK_LABELS = {
  o: 'owner block',
  m: 'maintenance',
  b: 'booked',
  r: 'reserved',
  pt: 'prep time',
  bw: 'booking window',
  sr: 'rule',
  bd: 'default block',
  abl: 'allotment',
  a: 'allotment',
};

function guestyBlockReasons(day) {
  const reasons = [];
  const blocks = day?.blocks && typeof day.blocks === 'object' ? day.blocks : null;
  if (blocks) {
    for (const [key, label] of Object.entries(GUESTY_BLOCK_LABELS)) {
      if (blocks[key]) reasons.push(label);
    }
  }
  const status = String(day?.status || '').trim().toLowerCase();
  if (status === 'booked' && !reasons.includes('booked')) reasons.push('booked');
  if (status === 'reserved' && !reasons.includes('reserved')) reasons.push('reserved');
  if (status && status !== 'available' && status !== 'booked' && status !== 'reserved' && !reasons.length) {
    reasons.push(status === 'unavailable' ? 'unavailable' : status);
  }
  if (day?.available === false && !reasons.length) reasons.push('unavailable');
  return reasons;
}

/**
 * A Guesty night is blocked when status is anything other than available,
 * or when any blocks.* flag is set.
 */
function guestyDayAvailability(day) {
  const reasons = guestyBlockReasons(day);
  const status = String(day?.status || '').trim().toLowerCase();
  const blocked = reasons.length > 0 || (Boolean(status) && status !== 'available') || day?.available === false;
  return {
    blocked,
    status: status || null,
    note: blocked ? `Guesty: ${(reasons.length ? reasons : ['unavailable']).join(' / ')}` : null,
  };
}

function isGuestyOriginatedBlock(row) {
  return Boolean(row?.is_blocked) && String(row?.note || '').startsWith('Guesty:');
}

function isManualPortalBlock(row) {
  return Boolean(row?.is_blocked) && !isGuestyOriginatedBlock(row);
}

function mapCalendarDays(data) {
  const days = calendarDaysFromResponse(data);
  const mapped = [];
  for (const day of days) {
    const date = dateOnly(day?.date);
    const price = guestyNightlyPrice(day);
    const availability = guestyDayAvailability(day);
    if (!date) continue;
    if (price == null && !availability.blocked && !availability.status) continue;
    mapped.push({
      date,
      price,
      status: availability.status,
      blocked: availability.blocked,
      blockNote: availability.note,
      blocks: day?.blocks && typeof day.blocks === 'object' ? day.blocks : null,
    });
  }
  return mapped;
}

function markupMultiplier(markupPercent) {
  const pct = Number(markupPercent);
  if (!Number.isFinite(pct) || pct === 0) return 1;
  return 1 + pct / 100;
}

function normalizeDiscount(discount) {
  if (!discount) return null;
  const type = String(discount.type || discount.discount_type || '').toLowerCase();
  const value = Number(discount.value ?? discount.discount_value);
  if ((type !== 'percent' && type !== 'flat') || !Number.isFinite(value) || value <= 0) return null;
  return { type, value };
}

function applyDiscount(base, discount) {
  const rate = finitePrice(base);
  if (rate == null) return 0;
  const normalized = normalizeDiscount(discount);
  if (!normalized) return rate;
  const cut = normalized.type === 'percent'
    ? rate * (normalized.value / 100)
    : normalized.value;
  return Math.max(0, Math.round((rate - cut) * 100) / 100);
}

function resolveDiscountForDate(date, propertyDiscount, ranges) {
  const day = dateOnly(date);
  const hits = (ranges || []).filter((row) => {
    const start = dateOnly(row.start_date);
    const end = dateOnly(row.end_date);
    return Boolean(day && start && end && start <= day && day <= end);
  });
  if (hits.length) {
    hits.sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')));
    return normalizeDiscount(hits[0]);
  }
  return normalizeDiscount(propertyDiscount);
}

function nightlyBasePrice(customPrice, propertyPrice) {
  if (customPrice != null && customPrice !== '') {
    const custom = finitePrice(customPrice);
    if (custom != null) return custom;
  }
  return finitePrice(propertyPrice) ?? 0;
}

/**
 * Guest nightly price:
 *   base (custom/Guesty price, else property price)
 *   -> minus discount, never below 0
 *   -> plus markup %
 */
function guestNightlyPrice(baseOrCustom, markupPercent, discount) {
  const rate = finitePrice(baseOrCustom);
  if (rate == null) return 0;
  const afterDiscount = applyDiscount(rate, discount);
  return Math.round(afterDiscount * markupMultiplier(markupPercent) * 100) / 100;
}

function guestNightlyPriceForDate({ customPrice, propertyPrice, markupPercent, date, propertyDiscount, ranges }) {
  const base = nightlyBasePrice(customPrice, propertyPrice);
  const discount = resolveDiscountForDate(date, propertyDiscount, ranges);
  return guestNightlyPrice(base, markupPercent, discount);
}

function isManualPriceOverride(row) {
  if (!row) return false;
  if (row.source === 'guesty') return false;
  if (row.source === 'manual' && row.custom_price != null) return true;
  return row.custom_price != null && row.source !== 'guesty';
}

/**
 * Plan an idempotent upsert for one Guesty night.
 * Copies Guesty price and availability. Leaves a manual custom_price in place.
 * Unblocks only rows whose block came from Guesty.
 */
function planPriceUpsert({ propertyId, date, guestyPrice, existing, nowIso, day }) {
  if (!propertyId || !date) {
    return { action: 'skip', reason: 'incomplete', row: null };
  }

  const availability = guestyDayAvailability(day || {
    status: undefined,
    blocks: undefined,
  });
  const manualPrice = isManualPriceOverride(existing);
  const fetchedPrice = finitePrice(guestyPrice);
  if (!manualPrice && fetchedPrice == null && !availability.blocked && !existing) {
    return { action: 'skip', reason: 'incomplete', row: null };
  }

  const nextPrice = manualPrice
    ? finitePrice(existing.custom_price)
    : (fetchedPrice != null ? fetchedPrice : finitePrice(existing?.custom_price));
  const nextSource = manualPrice
    ? (existing.source || 'manual')
    : (nextPrice != null || availability.blocked || existing?.source === 'guesty' ? 'guesty' : (existing?.source || null));

  let nextBlocked = Boolean(existing?.is_blocked);
  let nextNote = existing?.note || null;
  if (availability.blocked) {
    nextBlocked = true;
    if (!isManualPortalBlock(existing)) nextNote = availability.note;
  } else if (isGuestyOriginatedBlock(existing)) {
    nextBlocked = false;
    nextNote = null;
  }

  const samePrice = existing && finitePrice(existing.custom_price) === nextPrice;
  const sameSource = existing && (existing.source || null) === (nextSource || null);
  const sameBlock = existing && Boolean(existing.is_blocked) === nextBlocked;
  const sameNote = existing && (existing.note || null) === (nextNote || null);
  if (existing && samePrice && sameSource && sameBlock && sameNote) {
    const priceHeld = manualPrice && fetchedPrice != null && finitePrice(existing.custom_price) !== fetchedPrice;
    return { action: 'skip', reason: priceHeld ? 'manual_override' : 'unchanged', row: null };
  }
  if (!existing && nextPrice == null && !nextBlocked) {
    return { action: 'skip', reason: 'incomplete', row: null };
  }

  return {
    action: 'upsert',
    reason: manualPrice ? 'availability_only' : null,
    row: {
      property_id: propertyId,
      date,
      custom_price: nextPrice,
      source: nextSource,
      is_blocked: nextBlocked,
      note: nextNote,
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
  guestyDayAvailability,
  isGuestyOriginatedBlock,
  markupMultiplier,
  normalizeDiscount,
  applyDiscount,
  resolveDiscountForDate,
  nightlyBasePrice,
  guestNightlyPrice,
  guestNightlyPriceForDate,
  isManualPriceOverride,
  planPriceUpsert,
  parseCalendarWebhook,
};
