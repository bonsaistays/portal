/**
 * Inclusive calendar date ranges for portal batch edits.
 */

function dateOnly(value) {
  if (!value) return null;
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function normalizeRange(startDate, endDate) {
  let start = dateOnly(startDate);
  let end = dateOnly(endDate);
  if (!start || !end) return null;
  if (end < start) {
    const swap = start;
    start = end;
    end = swap;
  }
  return { start, end };
}

function eachDate(startDate, endDate) {
  const range = normalizeRange(startDate, endDate);
  if (!range) return [];
  const dates = [];
  let cur = range.start;
  while (cur <= range.end) {
    dates.push(cur);
    cur = addDays(cur, 1);
    if (dates.length > 400) break;
  }
  return dates;
}

function bookedDates(bookings) {
  const booked = new Set();
  for (const booking of bookings || []) {
    const checkIn = dateOnly(booking.check_in);
    const checkOut = dateOnly(booking.check_out);
    if (!checkIn || !checkOut) continue;
    let cur = checkIn;
    while (cur < checkOut) {
      booked.add(cur);
      cur = addDays(cur, 1);
    }
  }
  return booked;
}

function planRangeDates(startDate, endDate, bookings) {
  const range = normalizeRange(startDate, endDate);
  if (!range) return { start: null, end: null, dates: [], apply: [], skipped: [] };
  const dates = eachDate(range.start, range.end);
  const booked = bookedDates(bookings);
  const apply = [];
  const skipped = [];
  for (const date of dates) {
    if (booked.has(date)) skipped.push(date);
    else apply.push(date);
  }
  return { start: range.start, end: range.end, dates, apply, skipped };
}

function rangeLabel(startDate, endDate) {
  const range = normalizeRange(startDate, endDate);
  if (!range) return '';
  const nights = eachDate(range.start, range.end).length;
  const fmt = (iso) => {
    const d = new Date(`${iso}T12:00:00Z`);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  };
  return `${fmt(range.start)} to ${fmt(range.end)} (${nights} night${nights === 1 ? '' : 's'})`;
}

module.exports = {
  dateOnly,
  addDays,
  normalizeRange,
  eachDate,
  bookedDates,
  planRangeDates,
  rangeLabel,
};
