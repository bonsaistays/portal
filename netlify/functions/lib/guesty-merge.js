/**
 * One-time merge of duplicate Guesty + iCal booking pairs.
 * Dry-run by default. Never deletes rows. Never returns guest PII.
 */

const { dateOnly } = require('./guesty-map');
const { isBlank } = require('./guesty-match');

function pairKey(booking) {
  return `${booking.property_id}|${dateOnly(booking.check_in)}|${dateOnly(booking.check_out)}`;
}

function isGuestyRow(b) {
  return Boolean(b.guesty_reservation_id) || b.source === 'guesty';
}

function isIcalRow(b) {
  return b.source === 'ical' || Boolean(b.ical_uid);
}

function richness(b) {
  let score = 0;
  if (b.pre_arrival_complete) score += 8;
  if (!isBlank(b.guest_email)) score += 4;
  if (!isBlank(b.door_code) || b.seam_access_code_id) score += 3;
  if (!isBlank(b.guest_name)) score += 2;
  if (b.guesty_reservation_id) score += 2;
  if (b.ical_uid) score += 1;
  return score;
}

function findDuplicatePairs(bookings) {
  const groups = new Map();
  for (const b of bookings || []) {
    if (!b.property_id || !b.check_in || !b.check_out) continue;
    if (String(b.status || '') === 'cancelled') continue;
    const key = pairKey(b);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  }

  const pairs = [];
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    const guesty = rows.filter(isGuestyRow);
    const ical = rows.filter((r) => isIcalRow(r) && !isGuestyRow(r));
    if (!guesty.length || !ical.length) continue;
    const keep = [...guesty, ...ical].sort((a, b) => richness(b) - richness(a))[0];
    const drop = rows.find((r) => r.id !== keep.id);
    if (keep && drop) pairs.push({ keep, drop });
  }
  return pairs;
}

function mergePatch(keep, drop) {
  const patch = {};
  const fields = [
    'guest_name', 'guest_email', 'guest_phone', 'special_requests',
    'num_guests', 'guests', 'confirmation_code', 'airbnb_confirmation',
    'guesty_reservation_id', 'ical_uid', 'channel', 'total_price', 'currency',
    'door_code', 'guest_door_code', 'seam_access_code_id',
  ];
  for (const field of fields) {
    if (isBlank(keep[field]) && !isBlank(drop[field])) patch[field] = drop[field];
  }
  if (keep.source !== 'ical' && drop.source === 'ical') {
    // Keep ical source semantics when the surviving row absorbed an iCal stay.
    if (!keep.guesty_reservation_id && drop.ical_uid) patch.source = 'ical';
  }
  if (drop.source === 'ical' || drop.ical_uid) {
    if (isBlank(keep.ical_uid) && drop.ical_uid) patch.ical_uid = drop.ical_uid;
  }
  return patch;
}

async function mergeDuplicatePairs(sb, { apply } = {}) {
  let { data, error } = await sb
    .from('bookings')
    .select('id, property_id, check_in, check_out, status, source, ical_uid, guesty_reservation_id, guest_name, guest_email, guest_phone, special_requests, num_guests, guests, confirmation_code, airbnb_confirmation, channel, total_price, currency, door_code, guest_door_code, seam_access_code_id, pre_arrival_complete');
  if (error) {
    const fallback = await sb
      .from('bookings')
      .select('id, property_id, check_in, check_out, status, source, ical_uid, guesty_reservation_id, guest_name, guest_email, guest_phone, special_requests, num_guests, guests, confirmation_code, airbnb_confirmation, total_price, currency, door_code, guest_door_code, seam_access_code_id, pre_arrival_complete');
    if (fallback.error) throw new Error('Could not load bookings');
    data = fallback.data;
  }

  const pairs = findDuplicatePairs(data || []);
  const summary = {
    dry_run: !apply,
    pairs_found: pairs.length,
    merged: 0,
    cancelled_duplicates: 0,
  };

  if (!apply) return summary;

  for (const { keep, drop } of pairs) {
    const patch = mergePatch(keep, drop);
    if (Object.keys(patch).length) {
      const { error: upErr } = await sb.from('bookings').update(patch).eq('id', keep.id);
      if (upErr) throw new Error('Merge update failed');
    }
    const { error: cancelErr } = await sb.from('bookings').update({
      status: 'cancelled',
      admin_sync_note: 'Duplicate of another booking for the same property and dates; merged by Guesty sync.',
    }).eq('id', drop.id);
    if (cancelErr) {
      const { error: fallbackErr } = await sb.from('bookings').update({ status: 'cancelled' }).eq('id', drop.id);
      if (fallbackErr) throw new Error('Could not retire duplicate booking');
    }
    summary.merged += 1;
    summary.cancelled_duplicates += 1;
  }

  return summary;
}

module.exports = {
  findDuplicatePairs,
  mergePatch,
  mergeDuplicatePairs,
};
