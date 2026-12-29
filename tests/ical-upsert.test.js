const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { protectedGuestRow, findIcalTarget } = require('../netlify/functions/lib/ical-upsert');

describe('ical upsert protection', () => {
  it('protects rows with a Guesty id or a non-empty name', () => {
    assert.equal(protectedGuestRow({ guesty_reservation_id: 'g1', guest_name: null }), true);
    assert.equal(protectedGuestRow({ guest_name: 'Pat' }), true);
    assert.equal(protectedGuestRow({ guest_name: '' }), false);
  });

  it('matches an existing stay by property and dates when uid is new', () => {
    const bookings = [{
      id: '1',
      property_id: 'p1',
      check_in: '2026-07-01T00:00:00+00:00',
      check_out: '2026-07-04T00:00:00+00:00',
      status: 'upcoming',
      source: 'guesty',
    }];
    const hit = findIcalTarget({
      property_id: 'p1',
      ical_uid: 'uid-1',
      check_in: '2026-07-01',
      check_out: '2026-07-04',
    }, bookings);
    assert.equal(hit.id, '1');
  });
});
