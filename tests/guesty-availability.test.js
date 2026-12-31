const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  assertGuestyDatesAvailable,
  eachNight,
  dayIsAvailable,
  UNAVAILABLE_MESSAGE,
} = require('../netlify/functions/lib/guesty-availability');

describe('guesty availability', () => {
  it('lists stay nights excluding checkout', () => {
    assert.deepEqual(eachNight('2026-08-01', '2026-08-04'), ['2026-08-01', '2026-08-02', '2026-08-03']);
  });

  it('treats allotment and available status as open', () => {
    assert.equal(dayIsAvailable({ status: 'available' }), true);
    assert.equal(dayIsAvailable({ allotment: 1 }), true);
    assert.equal(dayIsAvailable({ status: 'booked' }), false);
    assert.equal(dayIsAvailable({ allotment: 0, status: 'available' }), false);
  });

  it('rejects blocked calendar nights before quoting', async () => {
    const calls = [];
    const request = async (path) => {
      calls.push(path);
      return {
        data: {
          data: {
            days: [
              { date: '2026-08-01', status: 'available' },
              { date: '2026-08-02', status: 'booked' },
            ],
          },
        },
      };
    };
    const result = await assertGuestyDatesAvailable({
      listingId: 'list_1',
      checkIn: '2026-08-01',
      checkOut: '2026-08-03',
      guestsCount: 2,
      request,
    });
    assert.equal(result.ok, false);
    assert.equal(result.unavailable, true);
    assert.equal(result.error, UNAVAILABLE_MESSAGE);
    assert.equal(calls.length, 1);
  });

  it('accepts open dates after a successful quote', async () => {
    const request = async (path) => {
      if (path.startsWith('/availability-pricing/')) {
        return {
          data: [
            { date: '2026-08-01', status: 'available' },
            { date: '2026-08-02', status: 'available' },
          ],
        };
      }
      if (path === '/quotes') return { data: { _id: 'q1' } };
      throw new Error('unexpected ' + path);
    };
    const result = await assertGuestyDatesAvailable({
      listingId: 'list_1',
      checkIn: '2026-08-01',
      checkOut: '2026-08-03',
      guestsCount: 2,
      request,
    });
    assert.equal(result.ok, true);
  });
});
