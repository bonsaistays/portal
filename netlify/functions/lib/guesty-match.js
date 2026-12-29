/**
 * Match Guesty reservations to existing bookings and build a safe patch.
 * Match order: guesty_reservation_id, confirmation_code, property_id+dates.
 */

const { dateOnly } = require('./guesty-map');

const GUEST_FIELDS = ['guest_name', 'guest_email', 'guest_phone', 'special_requests'];
const BASIC_FIELDS = [
  'check_in',
  'check_out',
  'property_id',
  'confirmation_code',
  'num_guests',
  'guests',
  'status',
  'total_price',
  'currency',
  'channel',
  'airbnb_confirmation',
];
const FILL_FIELDS = [...GUEST_FIELDS, ...BASIC_FIELDS, 'guesty_reservation_id'];

function isBlank(value) {
  if (value == null) return true;
  if (typeof value === 'string' && value.trim() === '') return true;
  return false;
}

function datesMatch(a, b) {
  const da = dateOnly(a);
  const db = dateOnly(b);
  return Boolean(da && db && da === db);
}

function overrideSet(booking) {
  const raw = booking?.manual_override_fields;
  if (!Array.isArray(raw)) return new Set();
  return new Set(raw.filter(Boolean));
}

function findMatchingBooking(mapped, bookings) {
  const rows = bookings || [];
  if (mapped.guesty_reservation_id) {
    const byId = rows.find((b) => b.guesty_reservation_id && b.guesty_reservation_id === mapped.guesty_reservation_id);
    if (byId) return { booking: byId, match: 'guesty_reservation_id' };
  }
  if (mapped.confirmation_code) {
    const code = String(mapped.confirmation_code).trim().toLowerCase();
    const byCode = rows.find((b) => {
      const candidates = [b.confirmation_code, b.airbnb_confirmation]
        .filter(Boolean)
        .map((v) => String(v).trim().toLowerCase());
      return candidates.includes(code);
    });
    if (byCode) return { booking: byCode, match: 'confirmation_code' };
  }
  if (mapped.property_id && mapped.check_in && mapped.check_out) {
    const byDates = rows.find((b) => (
      b.property_id === mapped.property_id
      && datesMatch(b.check_in, mapped.check_in)
      && datesMatch(b.check_out, mapped.check_out)
      && String(b.status || '') !== 'cancelled'
    ));
    if (byDates) return { booking: byDates, match: 'property_dates' };
  }
  return { booking: null, match: null };
}

function hasSeamCode(booking) {
  return Boolean(booking?.seam_access_code_id || booking?.door_code || booking?.guest_door_code);
}

/**
 * @returns {{
 *   action: 'insert'|'update'|'skip',
 *   reason?: string,
 *   patch: object,
 *   filledFields: string[],
 *   skippedProtection: boolean,
 *   cancellation: boolean,
 *   seamFlag: boolean,
 * }}
 */
function planBookingWrite(mapped, existing) {
  const filledFields = [];
  const cancellation = Boolean(mapped.canceled);

  if (!mapped.property_id || !mapped.check_in || !mapped.check_out || !mapped.guesty_reservation_id) {
    return {
      action: 'skip',
      reason: 'incomplete',
      patch: {},
      filledFields,
      skippedProtection: false,
      cancellation,
      seamFlag: false,
    };
  }

  if (!existing) {
    if (cancellation) {
      return {
        action: 'skip',
        reason: 'canceled_unmatched',
        patch: {},
        filledFields,
        skippedProtection: false,
        cancellation: true,
        seamFlag: false,
      };
    }
    const row = {
      property_id: mapped.property_id,
      check_in: mapped.check_in,
      check_out: mapped.check_out,
      status: mapped.status || 'upcoming',
      source: 'guesty',
      guesty_reservation_id: mapped.guesty_reservation_id,
    };
    for (const field of FILL_FIELDS) {
      if (field === 'status' || field === 'property_id' || field === 'check_in' || field === 'check_out') continue;
      if (!isBlank(mapped[field])) {
        row[field] = mapped[field];
        filledFields.push(field);
      }
    }
    for (const field of ['property_id', 'check_in', 'check_out', 'status', 'guesty_reservation_id']) {
      if (!filledFields.includes(field)) filledFields.push(field);
    }
    return {
      action: 'insert',
      patch: row,
      filledFields,
      skippedProtection: false,
      cancellation: false,
      seamFlag: false,
    };
  }

  const overrides = overrideSet(existing);
  const locked = existing.pre_arrival_complete === true;
  const patch = {};

  if (isBlank(existing.guesty_reservation_id) && mapped.guesty_reservation_id) {
    patch.guesty_reservation_id = mapped.guesty_reservation_id;
    filledFields.push('guesty_reservation_id');
  }

  if (cancellation) {
    if (!overrides.has('status') && existing.status !== 'cancelled') {
      patch.status = 'cancelled';
      filledFields.push('status');
    }
    const seamFlag = hasSeamCode(existing);
    if (seamFlag) {
      const note = 'Guesty cancelled this stay. Seam door code was left in place for manual review.';
      if (existing.admin_sync_note !== note) patch.admin_sync_note = note;
    }
    return {
      action: Object.keys(patch).length ? 'update' : 'skip',
      reason: Object.keys(patch).length ? undefined : 'cancellation_noop',
      patch,
      filledFields,
      skippedProtection: locked,
      cancellation: true,
      seamFlag,
    };
  }

  if (locked) {
    return {
      action: Object.keys(patch).length ? 'update' : 'skip',
      reason: 'pre_arrival_complete',
      patch,
      filledFields,
      skippedProtection: true,
      cancellation: false,
      seamFlag: false,
    };
  }

  for (const field of GUEST_FIELDS) {
    if (overrides.has(field)) continue;
    if (!isBlank(existing[field])) continue;
    if (isBlank(mapped[field])) continue;
    patch[field] = mapped[field];
    filledFields.push(field);
  }

  for (const field of BASIC_FIELDS) {
    if (field === 'status' && mapped.canceled) continue;
    if (overrides.has(field)) continue;
    if (isBlank(mapped[field])) continue;

    if (field === 'check_in' || field === 'check_out') {
      if (isBlank(existing[field])) {
        patch[field] = mapped[field];
        filledFields.push(field);
      }
      continue;
    }

    if (field === 'status') {
      if (isBlank(existing.status) && mapped.status) {
        patch.status = mapped.status;
        filledFields.push('status');
      }
      continue;
    }

    if (!isBlank(existing[field])) continue;
    patch[field] = mapped[field];
    filledFields.push(field);
  }

  // Keep source='ical' on calendar-imported rows.
  return {
    action: Object.keys(patch).length ? 'update' : 'skip',
    reason: Object.keys(patch).length ? undefined : 'nothing_to_fill',
    patch,
    filledFields,
    skippedProtection: false,
    cancellation: false,
    seamFlag: false,
  };
}

function emptyFieldCounts() {
  const counts = {};
  for (const field of FILL_FIELDS) counts[field] = 0;
  return counts;
}

module.exports = {
  GUEST_FIELDS,
  BASIC_FIELDS,
  FILL_FIELDS,
  isBlank,
  datesMatch,
  findMatchingBooking,
  planBookingWrite,
  emptyFieldCounts,
  hasSeamCode,
};
