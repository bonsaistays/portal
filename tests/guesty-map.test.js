const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { mapReservationToBooking, guestName } = require('../netlify/functions/lib/guesty-map');

describe('guesty mapper', () => {
  it('maps fullName, localized dates, guestsCount, dollars, and notes', () => {
    const mapped = mapReservationToBooking({
      _id: 'res_1',
      listingId: 'list_1',
      confirmationCode: 'ABC123',
      source: 'airbnb',
      status: 'confirmed',
      guestsCount: 4,
      checkInDateLocalized: '2026-07-01',
      checkOutDateLocalized: '2026-07-05',
      checkIn: '2026-07-01T20:00:00.000Z',
      specialRequests: 'Late arrival ok',
      guest: {
        fullName: 'Alex Guest',
        firstName: 'Alex',
        lastName: 'Guest',
        email: 'alex@example.com',
        phone: '+15555550100',
      },
      money: { hostPayout: 812.4, currency: 'CAD' },
    }, { propertyId: 'prop-1', today: '2026-06-01' });

    assert.equal(mapped.guest_name, 'Alex Guest');
    assert.equal(mapped.guest_email, 'alex@example.com');
    assert.equal(mapped.guest_phone, '+15555550100');
    assert.equal(mapped.num_guests, '4');
    assert.equal(mapped.guests, 4);
    assert.equal(mapped.check_in, '2026-07-01');
    assert.equal(mapped.check_out, '2026-07-05');
    assert.equal(mapped.confirmation_code, 'ABC123');
    assert.equal(mapped.channel, 'airbnb');
    assert.equal(mapped.total_price, 812);
    assert.equal(mapped.special_requests, 'Late arrival ok');
    assert.equal(mapped.guesty_reservation_id, 'res_1');
    assert.equal(mapped.property_id, 'prop-1');
    assert.equal(mapped.status, 'upcoming');
    assert.equal(Object.prototype.hasOwnProperty.call(mapped, 'arrival_time'), false);
  });

  it('falls back to first + last name and guestNotes', () => {
    assert.equal(guestName({ guest: { firstName: 'Sam', lastName: 'Lee' } }), 'Sam Lee');
    const mapped = mapReservationToBooking({
      reservationId: 'res_2',
      unitId: 'list_2',
      guestNotes: 'Need crib',
      guestsCount: 2,
      checkIn: '2026-08-10T15:00:00.000Z',
      checkOut: '2026-08-12T11:00:00.000Z',
      status: 'canceled',
      guest: { firstName: 'Sam', lastName: 'Lee' },
    }, { propertyId: 'prop-2' });
    assert.equal(mapped.guest_name, 'Sam Lee');
    assert.equal(mapped.special_requests, 'Need crib');
    assert.equal(mapped.canceled, true);
    assert.equal(mapped.status, 'cancelled');
    assert.equal(mapped.guesty_reservation_id, 'res_2');
  });
});
