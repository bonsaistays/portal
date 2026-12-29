/**
 * Map a Guesty reservation (report, v3, or legacy) onto bookings columns.
 * Does not set arrival_time. Money is stored in dollars.
 */

function dateOnly(value) {
  if (!value) return null;
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function guestName(reservation) {
  const guest = reservation.guest || reservation.guestDetails || {};
  const full = (guest.fullName || reservation.guestName || '').trim();
  if (full) return full;
  const first = (guest.firstName || reservation.firstName || '').trim();
  const last = (guest.lastName || reservation.lastName || '').trim();
  const combined = `${first} ${last}`.trim();
  return combined || null;
}

function guestEmail(reservation) {
  const guest = reservation.guest || {};
  return guest.email || reservation.guestEmail || null;
}

function guestPhone(reservation) {
  const guest = reservation.guest || {};
  if (guest.phone) return String(guest.phone);
  if (Array.isArray(guest.phones) && guest.phones[0]) {
    const p = guest.phones[0];
    return typeof p === 'string' ? p : (p.phone || p.number || null);
  }
  return reservation.guestPhone || null;
}

function specialRequests(reservation) {
  const notes = reservation.notes || {};
  const value = reservation.specialRequests
    || reservation.guestNotes
    || notes.specialRequests
    || notes.guest
    || notes.other
    || null;
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function moneyDollars(reservation) {
  const money = reservation.money || {};
  const raw = money.hostPayout
    ?? money.fareAccommodation
    ?? money.subTotalPrice
    ?? money.totalPaid
    ?? reservation.totalPrice
    ?? null;
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.round(n);
}

function listingIdOf(reservation) {
  return reservation.listingId
    || reservation.listing?._id
    || reservation.unitId
    || reservation.unitTypeId
    || reservation.stay?.[0]?.unitId
    || null;
}

function reservationIdOf(reservation) {
  return reservation._id || reservation.id || reservation.reservationId || null;
}

function mapGuestyStatus(status, checkIn, checkOut, today) {
  const s = String(status || '').toLowerCase();
  if (s === 'canceled' || s === 'cancelled' || s === 'declined' || s === 'expired') {
    return 'cancelled';
  }
  if (s === 'checked_out' || s === 'closed') return 'completed';
  if (s === 'checked_in') return 'active';
  const day = today || new Date().toISOString().slice(0, 10);
  if (checkIn && checkOut && checkIn <= day && checkOut >= day) return 'active';
  return 'upcoming';
}

function isCanceledStatus(status) {
  const s = String(status || '').toLowerCase();
  return s === 'canceled' || s === 'cancelled' || s === 'declined' || s === 'expired';
}

/**
 * @param {object} reservation
 * @param {{ propertyId?: string|null, today?: string }} [opts]
 */
function mapReservationToBooking(reservation, opts) {
  const checkIn = dateOnly(reservation.checkInDateLocalized || reservation.checkIn);
  const checkOut = dateOnly(reservation.checkOutDateLocalized || reservation.checkOut);
  const guestsCount = reservation.guestsCount
    ?? reservation.numberOfGuests?.numberOfAdults
    ?? reservation.guests
    ?? null;
  const guestsInt = guestsCount == null || guestsCount === '' ? null : Number(guestsCount);
  const confirmation = reservation.confirmationCode || null;
  const channel = reservation.source || reservation.platform || reservation.channel || null;

  return {
    guesty_reservation_id: reservationIdOf(reservation),
    listing_id: listingIdOf(reservation),
    property_id: opts?.propertyId || null,
    guest_name: guestName(reservation),
    guest_email: guestEmail(reservation),
    guest_phone: guestPhone(reservation),
    special_requests: specialRequests(reservation),
    check_in: checkIn,
    check_out: checkOut,
    num_guests: guestsInt == null || !Number.isFinite(guestsInt) ? null : String(guestsInt),
    guests: guestsInt == null || !Number.isFinite(guestsInt) ? null : guestsInt,
    confirmation_code: confirmation,
    airbnb_confirmation: confirmation,
    channel,
    total_price: moneyDollars(reservation),
    currency: reservation.money?.currency || reservation.currency || null,
    status: mapGuestyStatus(reservation.status, checkIn, checkOut, opts?.today),
    guesty_status: reservation.status || null,
    canceled: isCanceledStatus(reservation.status),
  };
}

module.exports = {
  dateOnly,
  guestName,
  mapReservationToBooking,
  mapGuestyStatus,
  isCanceledStatus,
  listingIdOf,
  reservationIdOf,
};
