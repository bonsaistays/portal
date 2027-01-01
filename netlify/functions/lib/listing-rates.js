/**
 * Lowest guest-facing nightly rate a listing can actually be booked at.
 * Uses calendar custom prices when present, otherwise the property base rate,
 * then applies the same discount and markup math as price-check.
 */

const { guestNightlyPriceForDate } = require('./guesty-price');
const { dateOnly, todayInToronto, addDays, startingFromNightly } = require('./stay-dates');
const { blockedDatesForProperty, blockedDatesByProperty } = require('./listing-availability');

function guestRateForNight({ customPrice, property, date, ranges }) {
  return guestNightlyPriceForDate({
    customPrice,
    propertyPrice: property.price,
    markupPercent: property.markup_percent,
    date,
    propertyDiscount: { type: property.discount_type, value: property.discount_value },
    ranges,
  });
}

function minRateFromRows({ property, overrides, blockedDates, ranges, today }) {
  const blocked = blockedDates instanceof Set ? blockedDates : new Set(blockedDates || []);
  const overrideMap = {};
  for (const row of overrides || []) {
    const date = dateOnly(row.date);
    if (date) overrideMap[date] = row;
  }

  const rates = [];
  let cursor = today;
  for (let i = 0; i < 366; i++) {
    const row = overrideMap[cursor];
    if (!blocked.has(cursor) && !row?.is_blocked) {
      const rate = guestRateForNight({
        customPrice: row?.custom_price,
        property,
        date: cursor,
        ranges,
      });
      if (rate > 0) rates.push(rate);
    }
    cursor = addDays(cursor, 1);
  }

  if (!rates.length) {
    const fallback = guestRateForNight({
      customPrice: null,
      property,
      date: today,
      ranges,
    });
    if (fallback > 0) rates.push(fallback);
  }

  const min = startingFromNightly(rates);
  return min == null ? null : Math.round(min * 100) / 100;
}

async function loadPropertyPricing(sb, propertyId) {
  const select = 'id, price, markup_percent, discount_type, discount_value, active, archived_at';
  let query = sb.from('properties').select(select).eq('active', true);
  if (propertyId) query = query.eq('id', propertyId);
  const { data, error } = await query;
  if (error) {
    const fallback = await sb
      .from('properties')
      .select('id, price, markup_percent, active, archived_at')
      .eq('active', true);
    if (fallback.error) throw fallback.error;
    const rows = (fallback.data || []).filter((row) => !row.archived_at && (!propertyId || row.id === propertyId));
    return rows;
  }
  return (data || []).filter((row) => !row.archived_at);
}

async function loadOverrides(sb, propertyId, fromDate) {
  let query = sb
    .from('property_calendar_overrides')
    .select('property_id, date, is_blocked, custom_price')
    .gte('date', fromDate);
  if (propertyId) query = query.eq('property_id', propertyId);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function loadDiscountRanges(sb, propertyId) {
  let query = sb
    .from('property_discount_ranges')
    .select('property_id, start_date, end_date, discount_type, discount_value, updated_at, created_at');
  if (propertyId) query = query.eq('property_id', propertyId);
  const { data, error } = await query;
  if (error) return [];
  return data || [];
}

async function startingRatesByProperty(sb, now) {
  const today = todayInToronto(now);
  const [properties, overrides, ranges, blocked] = await Promise.all([
    loadPropertyPricing(sb, null),
    loadOverrides(sb, null, today),
    loadDiscountRanges(sb, null),
    blockedDatesByProperty(sb, now),
  ]);

  const overridesByProperty = {};
  for (const row of overrides) {
    if (!overridesByProperty[row.property_id]) overridesByProperty[row.property_id] = [];
    overridesByProperty[row.property_id].push(row);
  }
  const rangesByProperty = {};
  for (const row of ranges) {
    if (!rangesByProperty[row.property_id]) rangesByProperty[row.property_id] = [];
    rangesByProperty[row.property_id].push(row);
  }

  const byProperty = {};
  for (const property of properties) {
    byProperty[property.id] = minRateFromRows({
      property,
      overrides: overridesByProperty[property.id] || [],
      blockedDates: blocked[property.id] || [],
      ranges: rangesByProperty[property.id] || [],
      today,
    });
  }
  return byProperty;
}

async function startingRateForProperty(sb, propertyId, now) {
  const today = todayInToronto(now);
  const [properties, overrides, ranges, blocked] = await Promise.all([
    loadPropertyPricing(sb, propertyId),
    loadOverrides(sb, propertyId, today),
    loadDiscountRanges(sb, propertyId),
    blockedDatesForProperty(sb, propertyId, now),
  ]);
  const property = properties[0];
  if (!property) return null;
  return minRateFromRows({
    property,
    overrides,
    blockedDates: blocked,
    ranges,
    today,
  });
}

module.exports = {
  minRateFromRows,
  startingRatesByProperty,
  startingRateForProperty,
};
