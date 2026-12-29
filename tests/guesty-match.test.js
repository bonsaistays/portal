const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { findMatchingBooking, planBookingWrite } = require('../netlify/functions/lib/guesty-match');

const mapped = {
  guesty_reservation_id: 'g-1',
  property_id: 'p-1',
  confirmation_code: 'CONF1',
  check_in: '2026-07-01',
  check_out: '2026-07-04',
  guest_name: 'Pat Guest',
  guest_email: 'pat@example.com',
  guest_phone: '555',
  special_requests: 'Quiet room',
  num_guests: '3',
  guests: 3,
  status: 'upcoming',
  canceled: false,
  channel: 'airbnb',
  total_price: 400,
  currency: 'CAD',
  airbnb_confirmation: 'CONF1',
};

describe('guesty matcher', () => {
  it('matches by guesty_reservation_id first', () => {
    const bookings = [
      { id: 'a', confirmation_code: 'CONF1', property_id: 'p-1', check_in: '2026-07-01', check_out: '2026-07-04' },
      { id: 'b', guesty_reservation_id: 'g-1', property_id: 'p-9' },
    ];
    const hit = findMatchingBooking(mapped, bookings);
    assert.equal(hit.match, 'guesty_reservation_id');
    assert.equal(hit.booking.id, 'b');
  });

  it('matches confirmation_code then property dates', () => {
    const byCode = findMatchingBooking(mapped, [
      { id: 'c', confirmation_code: 'CONF1', property_id: 'other' },
    ]);
    assert.equal(byCode.match, 'confirmation_code');

    const byDates = findMatchingBooking(mapped, [
      { id: 'd', property_id: 'p-1', check_in: '2026-07-01T00:00:00+00:00', check_out: '2026-07-04T00:00:00+00:00', source: 'ical', status: 'upcoming' },
    ]);
    assert.equal(byDates.match, 'property_dates');
    assert.equal(byDates.booking.id, 'd');
  });

  it('fills only blank guest fields and keeps ical source', () => {
    const existing = {
      id: 'ical-1',
      property_id: 'p-1',
      check_in: '2026-07-01',
      check_out: '2026-07-04',
      guest_name: 'Already Named',
      guest_email: null,
      source: 'ical',
      status: 'upcoming',
      pre_arrival_complete: false,
    };
    const plan = planBookingWrite(mapped, existing);
    assert.equal(plan.action, 'update');
    assert.equal(plan.patch.guest_name, undefined);
    assert.equal(plan.patch.guest_email, 'pat@example.com');
    assert.equal(plan.patch.source, undefined);
    assert.equal(plan.patch.guesty_reservation_id, 'g-1');
    assert.equal(plan.patch.arrival_time, undefined);
  });

  it('skips pre_arrival_complete bookings except linking the Guesty id', () => {
    const existing = {
      id: 'done',
      property_id: 'p-1',
      guest_name: 'Pat Guest',
      pre_arrival_complete: true,
      status: 'upcoming',
    };
    const plan = planBookingWrite(mapped, existing);
    assert.equal(plan.skippedProtection, true);
    assert.equal(plan.patch.guest_email, undefined);
    assert.equal(plan.patch.guesty_reservation_id, 'g-1');
  });

  it('skips manual_override_fields', () => {
    const existing = {
      id: 'edited',
      property_id: 'p-1',
      guest_email: null,
      guest_name: null,
      manual_override_fields: ['guest_email'],
      pre_arrival_complete: false,
      status: 'upcoming',
      check_in: '2026-07-01',
      check_out: '2026-07-04',
    };
    const plan = planBookingWrite(mapped, existing);
    assert.equal(plan.patch.guest_email, undefined);
    assert.equal(plan.patch.guest_name, 'Pat Guest');
  });

  it('cancels without deleting and flags Seam codes', () => {
    const existing = {
      id: 'stay',
      status: 'upcoming',
      seam_access_code_id: 'seam-1',
      door_code: '1234',
      pre_arrival_complete: true,
    };
    const plan = planBookingWrite({ ...mapped, canceled: true, status: 'cancelled' }, existing);
    assert.equal(plan.action, 'update');
    assert.equal(plan.patch.status, 'cancelled');
    assert.equal(plan.cancellation, true);
    assert.equal(plan.seamFlag, true);
    assert.match(plan.patch.admin_sync_note, /Seam door code/);
  });

  it('inserts unmatched active reservations as source=guesty', () => {
    const plan = planBookingWrite(mapped, null);
    assert.equal(plan.action, 'insert');
    assert.equal(plan.patch.source, 'guesty');
    assert.equal(plan.patch.arrival_time, undefined);
    assert.equal(plan.filledFields.filter((f) => f === 'guesty_reservation_id').length, 1);
  });
});
