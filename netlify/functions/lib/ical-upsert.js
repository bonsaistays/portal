/**
 * iCal booking upsert that never overwrites guest details when the row is
 * already named or linked to a Guesty reservation.
 */

const { dateOnly } = require('./guesty-map');

function isBlank(value) {
  return value == null || (typeof value === 'string' && value.trim() === '');
}

function datesMatch(a, b) {
  return dateOnly(a) && dateOnly(a) === dateOnly(b);
}

function findIcalTarget(rec, bookings) {
  if (rec.ical_uid) {
    const byUid = bookings.find((b) => b.ical_uid && b.ical_uid === rec.ical_uid);
    if (byUid) return byUid;
  }
  return bookings.find((b) => (
    b.property_id === rec.property_id
    && datesMatch(b.check_in, rec.check_in)
    && datesMatch(b.check_out, rec.check_out)
    && String(b.status || '') !== 'cancelled'
  )) || null;
}

function protectedGuestRow(booking) {
  if (!booking) return false;
  if (booking.guesty_reservation_id) return true;
  if (!isBlank(booking.guest_name)) return true;
  return false;
}

/**
 * Apply one iCal event to the in-memory booking list and persist.
 */
async function upsertIcalRecord(sb, rec, bookings) {
  const existing = findIcalTarget(rec, bookings);

  if (!existing) {
    const insert = {
      property_id: rec.property_id,
      ical_uid: rec.ical_uid,
      check_in: rec.check_in,
      check_out: rec.check_out,
      source: 'ical',
      status: rec.status,
    };
    if (!isBlank(rec.guest_name)) insert.guest_name = rec.guest_name;
    if (!isBlank(rec.airbnb_confirmation)) insert.airbnb_confirmation = rec.airbnb_confirmation;
    const { data, error } = await sb.from('bookings').insert(insert).select('id').maybeSingle();
    if (error) throw new Error(error.message);
    bookings.push({ ...insert, id: data?.id });
    return 'inserted';
  }

  const patch = {};
  if (isBlank(existing.ical_uid) && rec.ical_uid) patch.ical_uid = rec.ical_uid;
  if (rec.check_in && dateOnly(existing.check_in) !== rec.check_in) patch.check_in = rec.check_in;
  if (rec.check_out && dateOnly(existing.check_out) !== rec.check_out) patch.check_out = rec.check_out;
  if (rec.status && existing.status !== 'cancelled' && existing.pre_arrival_complete !== true) {
    if (existing.status !== rec.status && (existing.status === 'upcoming' || existing.status === 'active' || isBlank(existing.status))) {
      patch.status = rec.status;
    }
  }

  if (!protectedGuestRow(existing)) {
    if (isBlank(existing.guest_name) && !isBlank(rec.guest_name)) patch.guest_name = rec.guest_name;
    if (isBlank(existing.airbnb_confirmation) && !isBlank(rec.airbnb_confirmation)) {
      patch.airbnb_confirmation = rec.airbnb_confirmation;
    }
  } else if (isBlank(existing.airbnb_confirmation) && !isBlank(rec.airbnb_confirmation)) {
    patch.airbnb_confirmation = rec.airbnb_confirmation;
  }

  if (!Object.keys(patch).length) return 'unchanged';

  const { error } = await sb.from('bookings').update(patch).eq('id', existing.id);
  if (error) throw new Error(error.message);
  Object.assign(existing, patch);
  return 'updated';
}

async function loadBookingsForIcal(sb) {
  const { data, error } = await sb
    .from('bookings')
    .select('id, property_id, ical_uid, check_in, check_out, guest_name, guest_email, guest_phone, airbnb_confirmation, status, source, guesty_reservation_id, pre_arrival_complete');
  if (error) throw new Error(error.message);
  return data || [];
}

module.exports = {
  upsertIcalRecord,
  loadBookingsForIcal,
  findIcalTarget,
  protectedGuestRow,
};
