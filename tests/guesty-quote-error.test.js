const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { dateOnly, quoteBody } = require('../netlify/functions/lib/guesty-availability');
const { sanitizeGuestyErrorDetail, guestyHttpError } = require('../netlify/functions/lib/guesty-openapi');
const {
  createQuote,
  formatPushError,
  pushPaidBookingToGuesty,
} = require('../netlify/functions/lib/guesty-push');

function fakeSb(booking, property) {
  const state = { booking: { ...booking }, property: { ...property } };
  return {
    state,
    from(table) {
      const api = {
        select() { return api; },
        eq() { return api; },
        maybeSingle: async () => {
          if (table === 'bookings') return { data: { ...state.booking }, error: null };
          if (table === 'properties') return { data: { ...state.property }, error: null };
          return { data: null, error: null };
        },
        update(patch) {
          return {
            eq: async () => {
              if (table === 'bookings') Object.assign(state.booking, patch);
              return { error: null };
            },
          };
        },
      };
      return api;
    },
  };
}

describe('guesty quote dates', () => {
  it('formats postgres timestamps and Date objects as YYYY-MM-DD', () => {
    assert.equal(dateOnly('2027-03-09 15:00:00+00'), '2027-03-09');
    assert.equal(dateOnly('2027-03-09T15:00:00.000Z'), '2027-03-09');
    assert.equal(dateOnly(new Date('2027-03-09T15:00:00.000Z')), '2027-03-09');
  });

  it('builds a documented quote body from booking timestamps', () => {
    const body = quoteBody({
      listingId: 'list_1',
      checkIn: '2027-03-09 15:00:00+00',
      checkOut: '2027-03-11 11:00:00+00',
      guestsCount: '1',
      source: 'Bonsai Direct',
    });
    assert.equal(body.checkInDateLocalized, '2027-03-09');
    assert.equal(body.checkOutDateLocalized, '2027-03-11');
    assert.equal(body.guestsCount, 1);
    assert.equal(body.numberOfGuests.numberOfAdults, 1);
    assert.equal(body.source, 'Bonsai Direct');
    assert.equal(body.ignoreCalendar, false);
    assert.equal(body.ignoreTerms, false);
    assert.equal(body.ignoreBlocks, false);
  });
});

describe('guesty 400 error detail', () => {
  it('keeps the Guesty validation message and strips tokens and emails', () => {
    const detail = sanitizeGuestyErrorDetail({
      message: 'source is invalid',
      error: { message: 'Bearer abc.def.ghi is not allowed for pat@example.com' },
    });
    assert.match(detail, /source is invalid/);
    assert.doesNotMatch(detail, /abc\.def\.ghi/);
    assert.doesNotMatch(detail, /pat@example.com/);
    assert.match(detail, /\[redacted/);
  });

  it('puts the sanitized Guesty body on the thrown error', () => {
    const err = guestyHttpError('POST', '/quotes', 400, { message: 'listingId is required' }, '');
    assert.equal(err.status, 400);
    assert.match(err.message, /POST \/quotes failed \(400\): listingId is required/);
  });
});

describe('guesty quote source fallback', () => {
  const booking = {
    check_in: '2027-03-09 15:00:00+00',
    check_out: '2027-03-11 11:00:00+00',
    num_guests: '1',
  };

  it('retries POST /quotes with source manual when Bonsai Direct is rejected', async () => {
    const sources = [];
    const request = async (path, opts = {}) => {
      assert.equal(path, '/quotes');
      sources.push(opts.body.source);
      if (opts.body.source !== 'manual') {
        const err = new Error('Guesty Open API POST /quotes failed (400): source is not allowed');
        err.status = 400;
        err.detail = 'source is not allowed';
        throw err;
      }
      return { data: { _id: 'quote_manual' } };
    };
    const result = await createQuote(request, booking, 'list_1');
    assert.deepEqual(sources, ['Bonsai Direct', 'manual']);
    assert.equal(result.quote._id, 'quote_manual');
    assert.equal(result.source, 'manual');
  });

  it('stores the sanitized Guesty 400 message on the booking', async () => {
    const sb = fakeSb(
      {
        id: 'b1',
        property_id: 'p1',
        status: 'confirmed',
        amount_paid_cents: 100,
        guesty_push_attempts: 0,
        check_in: '2027-03-09 15:00:00+00',
        check_out: '2027-03-11 11:00:00+00',
        num_guests: '1',
        guest_name: 'Pat Guest',
      },
      { id: 'p1', name: 'Linked Home', guesty_listing_id: 'list_1' },
    );
    const request = async (path) => {
      if (path.includes('/reservations-reports/')) return { data: { results: [] } };
      const err = new Error('Guesty Open API POST /quotes failed (400): minNights is 3');
      err.status = 400;
      err.detail = 'minNights is 3';
      throw err;
    };
    await assert.rejects(() => pushPaidBookingToGuesty({
      sb,
      bookingId: 'b1',
      request,
      now: Date.parse('2026-12-31T00:00:00Z'),
    }));
    assert.equal(sb.state.booking.guesty_push_status, 'failed');
    assert.match(sb.state.booking.guesty_push_error, /POST \/quotes failed \(400\)/);
    assert.match(sb.state.booking.guesty_push_error, /minNights is 3/);
    assert.equal(formatPushError({ message: 'Bearer tok_secret failed for a@b.com' }).includes('tok_secret'), false);
  });
});
