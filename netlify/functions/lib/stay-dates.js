/**
 * Timezone-safe stay dates for listing calendars and availability checks.
 * Calendar days are YYYY-MM-DD strings. Stay nights are check-in inclusive
 * and check-out exclusive. Arithmetic uses UTC noon so local offsets cannot
 * shift the civil date.
 */

const LISTING_TIME_ZONE = 'America/Toronto';

function dateOnly(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function addDays(isoDate, days) {
  const start = dateOnly(isoDate);
  if (!start) return null;
  const d = new Date(`${start}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function todayInToronto(now) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: LISTING_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now || new Date());
}

function nightsBetween(checkIn, checkOut) {
  const start = dateOnly(checkIn);
  const end = dateOnly(checkOut);
  if (!start || !end || end <= start) return 0;
  const ms = new Date(`${end}T12:00:00Z`) - new Date(`${start}T12:00:00Z`);
  return Math.round(ms / 86400000);
}

function eachNight(checkIn, checkOut) {
  const nights = [];
  let cursor = dateOnly(checkIn);
  const end = dateOnly(checkOut);
  if (!cursor || !end) return nights;
  while (cursor < end) {
    nights.push(cursor);
    cursor = addDays(cursor, 1);
    if (nights.length > 400) break;
  }
  return nights;
}

function bookingNightDates(checkIn, checkOut) {
  return eachNight(dateOnly(checkIn), dateOnly(checkOut));
}

function expandBlockedRanges(ranges) {
  const blocked = new Set();
  for (const range of ranges || []) {
    const start = dateOnly(range?.start);
    const end = dateOnly(range?.end);
    if (!start || !end) continue;
    for (const night of eachNight(start, end)) blocked.add(night);
  }
  return blocked;
}

function mergeBlockedDates(...groups) {
  const blocked = new Set();
  for (const group of groups) {
    if (!group) continue;
    const values = group instanceof Set ? group : group;
    for (const value of values) {
      const date = dateOnly(value);
      if (date) blocked.add(date);
    }
  }
  return blocked;
}

function evaluateStay({ checkIn, checkOut, blockedDates, minNights }) {
  const start = dateOnly(checkIn);
  const end = dateOnly(checkOut);
  const blocked = blockedDates instanceof Set ? blockedDates : mergeBlockedDates(blockedDates);
  if (!start || !end || end <= start) {
    return {
      available: false,
      reason: 'invalid_range',
      message: 'Check-out must be after check-in.',
    };
  }

  const nights = eachNight(start, end);
  const blockedNight = nights.find((night) => blocked.has(night));
  if (blockedNight) {
    return {
      available: false,
      reason: 'blocked',
      blocked_date: blockedNight,
      message: 'These dates include a booked night. Please choose different dates.',
    };
  }

  const min = Number(minNights);
  if (Number.isFinite(min) && min > 1 && nights.length < min) {
    return {
      available: false,
      reason: 'min_nights',
      min_nights: min,
      nights: nights.length,
      message: `This home requires a minimum of ${min} nights.`,
    };
  }

  return { available: true, reason: null, nights: nights.length, message: null };
}

function nextSelection(state, dateStr, blockedDates) {
  const clicked = dateOnly(dateStr);
  const blocked = blockedDates instanceof Set ? blockedDates : mergeBlockedDates(blockedDates);
  const start = dateOnly(state?.start);
  const end = dateOnly(state?.end);
  if (!clicked) return { start, end };

  const nightOpen = !blocked.has(clicked);

  if (start && end) {
    return nightOpen ? { start: clicked, end: null } : { start, end };
  }

  if (!start) {
    return nightOpen ? { start: clicked, end: null } : { start: null, end: null };
  }

  if (clicked <= start) {
    return nightOpen ? { start: clicked, end: null } : { start, end: null };
  }

  const stay = evaluateStay({ checkIn: start, checkOut: clicked, blockedDates: blocked });
  if (stay.available) return { start, end: clicked };

  if (nightOpen) return { start: clicked, end: null };
  return { start, end: null };
}

function startingFromNightly(rates) {
  const values = (rates || [])
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (!values.length) return null;
  return Math.min(...values);
}

function formatStartingFrom(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return 'Contact us';
  return `Starting from $${Math.round(n)} / night`;
}

module.exports = {
  LISTING_TIME_ZONE,
  dateOnly,
  addDays,
  todayInToronto,
  nightsBetween,
  eachNight,
  bookingNightDates,
  expandBlockedRanges,
  mergeBlockedDates,
  evaluateStay,
  nextSelection,
  startingFromNightly,
  formatStartingFrom,
};
