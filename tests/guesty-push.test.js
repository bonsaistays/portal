const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { findMatchingBooking, planBookingWrite } = require('../netlify/functions/lib/guesty-match');
const {
  pushPaidBookingToGuesty,
  paidDollars,
  folioTotal,
  recordedPaymentExists,
  backoffMs,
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

describe('guesty pull matches pushed portal bookings', () => {
  it('matches an existing portal booking by guesty_reservation_id and does not insert', () => {
    const mapped = {
      guesty_reservation_id: 'res_portal_1',
      property_id: 'p-1',
      confirmation_code: 'GY-1',
      check_in: '2026-09-10',
      check_out: '2026-09-12',
      guest_name: 'Pat Guest',
      status: 'upcoming',
      canceled: false,
    };
    const bookings = [{
      id: 'portal-1',
      property_id: 'p-1',
      check_in: '2026-09-10T15:00:00',
      check_out: '2026-09-12T11:00:00',
      status: 'confirmed',
      source: 'portal',
      guest_name: 'Pat Guest',
      guesty_reservation_id: 'res_portal_1',
      confirmation_code: 'GY-1',
    }];
    const hit = findMatchingBooking(mapped, bookings);
    assert.equal(hit.match, 'guesty_reservation_id');
    assert.equal(hit.booking.id, 'portal-1');
    const plan = planBookingWrite(mapped, hit.booking);
    assert.notEqual(plan.action, 'insert');
  });
});

describe('guesty push helpers', () => {
  it('reads paid dollars from cents and detects recorded payments', () => {
    assert.equal(paidDollars({ amount_paid_cents: 12345 }), 123.45);
    assert.equal(folioTotal({ invoiceItems: [{ totalPrice: 100 }, { totalPrice: 23.45 }] }), 123.45);
    assert.equal(recordedPaymentExists({
      payments: [{ note: 'Collected via Stripe Checkout portal:b1', status: 'SUCCEEDED' }],
    }, 'b1'), true);
    assert.equal(backoffMs(1), 60 * 1000);
    assert.equal(backoffMs(3), 4 * 60 * 1000);
  });
});

describe('guesty push', () => {
  it('skips unlinked properties', async () => {
    const sb = fakeSb(
      { id: 'b1', property_id: 'p1', status: 'confirmed', amount_paid_cents: 20000 },
      { id: 'p1', name: 'Manual Home', guesty_listing_id: null },
    );
    const result = await pushPaidBookingToGuesty({ sb, bookingId: 'b1', request: async () => { throw new Error('no guesty'); } });
    assert.equal(result.skipped, true);
    assert.equal(sb.state.booking.guesty_push_status, 'skipped');
  });

  it('creates a confirmed reservation, saves the id, adjusts fare, and records payment', async () => {
    const sb = fakeSb(
      {
        id: 'b1',
        property_id: 'p1',
        status: 'confirmed',
        guest_name: 'Pat Guest',
        guest_email: 'pat@example.com',
        guest_phone: '+14165550100',
        check_in: '2026-09-10T15:00:00',
        check_out: '2026-09-12T11:00:00',
        num_guests: '2',
        amount_paid_cents: 25000,
        guesty_push_attempts: 0,
      },
      { id: 'p1', name: 'Linked Home', guesty_listing_id: 'list_1' },
    );

    const calls = [];
    const request = async (path, opts = {}) => {
      calls.push({ path, method: opts.method || 'GET', body: opts.body || null });
      if (path.includes('/reservations-reports/')) return { data: { results: [] } };
      if (path === '/quotes') return { data: { _id: 'quote_1', rates: { ratePlans: [{ ratePlan: { _id: 'rp1' } }] } } };
      if (path === '/guests-crud') return { data: { _id: 'guest_1' } };
      if (path === '/reservations-v3/quote') {
        return { data: { reservationId: 'res_1', confirmationCode: 'GY-99' } };
      }
      if (path === '/guest-folio/invoice-items') {
        return { data: { results: [{ reservationId: 'res_1', currency: 'CAD', invoiceItems: [{ normalType: 'AF', totalPrice: 200 }] }] } };
      }
      if (path === '/price-adjustments/manual-total-amount') {
        return { data: { invoiceItems: [{ normalType: 'AF', totalPrice: 250 }] } };
      }
      if (path === '/payments') return { data: { payments: [] } };
      if (path === '/payments/record') return { data: { status: 'SUCCEEDED' } };
      throw new Error('unexpected ' + path);
    };

    const result = await pushPaidBookingToGuesty({
      sb,
      bookingId: 'b1',
      request,
      now: Date.parse('2026-12-31T00:00:00Z'),
    });

    assert.equal(result.ok, true);
    assert.equal(result.reservationId, 'res_1');
    assert.equal(sb.state.booking.guesty_reservation_id, 'res_1');
    assert.equal(sb.state.booking.confirmation_code, 'GY-99');
    assert.equal(sb.state.booking.guesty_push_status, 'pushed');

    const create = calls.find((c) => c.path === '/reservations-v3/quote');
    assert.equal(create.body.status, 'confirmed');
    assert.equal(create.body.guestId, 'guest_1');
    assert.equal(create.body.originId, 'b1');

    const adjust = calls.find((c) => c.path === '/price-adjustments/manual-total-amount');
    assert.equal(adjust.body.priceAdjustments[0].normalType, 'AF');
    assert.equal(adjust.body.priceAdjustments[0].amount, 50);

    const record = calls.find((c) => c.path === '/payments/record');
    assert.equal(record.body.amount, 250);
    assert.equal(record.body.paymentMethod.method, 'CREDIT');
    assert.match(record.body.note, /portal:b1/);
    assert.equal(calls.some((c) => c.path === '/payments' && c.method === 'POST'), false);
  });

  it('is idempotent when the reservation id is already saved', async () => {
    const sb = fakeSb(
      {
        id: 'b1',
        property_id: 'p1',
        status: 'confirmed',
        guesty_reservation_id: 'res_1',
        confirmation_code: 'GY-99',
        amount_paid_cents: 25000,
        guesty_push_status: 'failed',
        guesty_push_attempts: 1,
        check_in: '2026-09-10',
        check_out: '2026-09-12',
      },
      { id: 'p1', guesty_listing_id: 'list_1' },
    );
    const calls = [];
    const request = async (path, opts = {}) => {
      calls.push(path);
      if (path === '/guest-folio/invoice-items') {
        return { data: { results: [{ invoiceItems: [{ normalType: 'AF', totalPrice: 250 }] }] } };
      }
      if (path === '/payments') {
        return { data: { payments: [{ note: 'Collected via Stripe Checkout portal:b1', status: 'SUCCEEDED' }] } };
      }
      throw new Error('unexpected ' + path);
    };
    const result = await pushPaidBookingToGuesty({ sb, bookingId: 'b1', request });
    assert.equal(result.ok, true);
    assert.equal(calls.includes('/quotes'), false);
    assert.equal(calls.includes('/reservations-v3/quote'), false);
    assert.equal(calls.includes('/payments/record'), false);
    assert.equal(sb.state.booking.guesty_push_status, 'pushed');
  });

  it('persists failure and backoff without throwing away the booking', async () => {
    const sb = fakeSb(
      {
        id: 'b1',
        property_id: 'p1',
        status: 'confirmed',
        amount_paid_cents: 25000,
        guesty_push_attempts: 0,
        check_in: '2026-09-10',
        check_out: '2026-09-12',
        guest_name: 'Pat Guest',
      },
      { id: 'p1', name: 'Linked Home', guesty_listing_id: 'list_1' },
    );
    const request = async (path) => {
      if (path.includes('/reservations-reports/')) return { data: { results: [] } };
      const err = new Error('Guesty Open API POST /quotes failed (500)');
      err.status = 500;
      throw err;
    };
    await assert.rejects(() => pushPaidBookingToGuesty({
      sb,
      bookingId: 'b1',
      request,
      now: Date.parse('2026-12-31T00:00:00Z'),
    }));
    assert.equal(sb.state.booking.status, 'confirmed');
    assert.equal(sb.state.booking.guesty_push_status, 'failed');
    assert.equal(sb.state.booking.guesty_push_attempts, 1);
    assert.ok(sb.state.booking.guesty_push_error);
    assert.ok(sb.state.booking.guesty_push_next_retry_at);
  });
});
