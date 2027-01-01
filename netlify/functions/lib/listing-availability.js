/**
 * Shared listing availability: portal calendar blocks plus booked stay nights.
 * Returns dates only. Never notes, tags, guest details, or iCal URLs.
 */

const {
  dateOnly,
  todayInToronto,
  addDays,
  bookingNightDates,
  mergeBlockedDates,
} = require('./stay-dates');

function windowStart(now) {
  return addDays(todayInToronto(now), -1);
}

async function loadOverrideBlocks(sb, propertyId, fromDate) {
  let query = sb
    .from('property_calendar_overrides')
    .select('property_id, date')
    .eq('is_blocked', true)
    .gte('date', fromDate);
  if (propertyId) query = query.eq('property_id', propertyId);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function loadBookingNights(sb, propertyId, fromDate) {
  let query = sb
    .from('bookings')
    .select('property_id, check_in, check_out, status')
    .gte('check_out', fromDate);
  if (propertyId) query = query.eq('property_id', propertyId);
  const { data, error } = await query;
  if (error) throw error;

  const rows = [];
  for (const booking of data || []) {
    const status = String(booking.status || '').toLowerCase();
    if (status === 'cancelled' || status === 'canceled') continue;
    const nights = bookingNightDates(booking.check_in, booking.check_out);
    for (const date of nights) {
      if (date >= fromDate) {
        rows.push({ property_id: booking.property_id, date });
      }
    }
  }
  return rows;
}

async function blockedDatesForProperty(sb, propertyId, now) {
  const fromDate = windowStart(now);
  const [overrides, bookings] = await Promise.all([
    loadOverrideBlocks(sb, propertyId, fromDate),
    loadBookingNights(sb, propertyId, fromDate),
  ]);
  return [...mergeBlockedDates(
    overrides.map((row) => dateOnly(row.date)),
    bookings.map((row) => dateOnly(row.date)),
  )].sort();
}

async function blockedDatesByProperty(sb, now) {
  const fromDate = windowStart(now);
  const [overrides, bookings] = await Promise.all([
    loadOverrideBlocks(sb, null, fromDate),
    loadBookingNights(sb, null, fromDate),
  ]);
  const byProperty = {};
  for (const row of [...overrides, ...bookings]) {
    const propertyId = row?.property_id;
    const date = dateOnly(row?.date);
    if (!propertyId || !date) continue;
    if (!byProperty[propertyId]) byProperty[propertyId] = new Set();
    byProperty[propertyId].add(date);
  }
  const out = {};
  for (const [propertyId, dates] of Object.entries(byProperty)) {
    out[propertyId] = [...dates].sort();
  }
  return out;
}

module.exports = {
  blockedDatesForProperty,
  blockedDatesByProperty,
};
