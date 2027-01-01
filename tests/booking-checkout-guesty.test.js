const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

describe('create-booking-checkout Guesty availability', () => {
  const originalFetch = global.fetch;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
    process.env.SUPABASE_SERVICE_KEY = 'service_dummy';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env.STRIPE_SECRET_KEY = originalEnv.STRIPE_SECRET_KEY;
    process.env.SUPABASE_SERVICE_KEY = originalEnv.SUPABASE_SERVICE_KEY;
    process.env.SUPABASE_URL = originalEnv.SUPABASE_URL;
  });

  it('rejects a Guesty-linked stay when dates are closed', async () => {
    global.fetch = async (url) => {
      const href = String(url);
      if (href.includes('/properties?')) {
        return jsonResponse([{ id: 'p1', name: 'Linked', price: 200, markup_percent: 10, guesty_listing_id: 'list_1' }]);
      }
      if (href.includes('/property_calendar_overrides?')) return jsonResponse([]);
      if (href.includes('/property_fees?')) return jsonResponse([]);
      if (href.includes('/property_discount_ranges?')) return jsonResponse([]);
      if (href.includes('/bookings?')) return jsonResponse([]);
      throw new Error('unexpected fetch ' + href);
    };

    const availability = require('../netlify/functions/lib/guesty-availability');
    const original = availability.assertGuestyDatesAvailable;
    availability.assertGuestyDatesAvailable = async () => ({
      ok: false,
      unavailable: true,
      error: availability.UNAVAILABLE_MESSAGE,
    });

    delete require.cache[require.resolve('../netlify/functions/create-booking-checkout')];
    const { handler } = require('../netlify/functions/create-booking-checkout');
    const res = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        guest_name: 'Pat Guest',
        guest_email: 'pat@example.com',
        property_id: 'p1',
        check_in: '2026-09-10',
        check_out: '2026-09-12',
        num_guests: 2,
      }),
    });
    availability.assertGuestyDatesAvailable = original;
    assert.equal(res.statusCode, 409);
    assert.match(JSON.parse(res.body).error, /no longer available/);
  });

  it('does not call Guesty for unlinked properties', async () => {
    let inserted = null;
    let patched = null;
    let stripeAmount = null;
    global.fetch = async (url, init = {}) => {
      const href = String(url);
      if (href.includes('/properties?')) {
        return jsonResponse([{
          id: 'p2',
          name: 'Manual',
          price: 200,
          markup_percent: 0,
          discount_type: 'percent',
          discount_value: 10,
          guesty_listing_id: null,
        }]);
      }
      if (href.includes('/property_calendar_overrides?')) return jsonResponse([]);
      if (href.includes('/property_fees?')) return jsonResponse([]);
      if (href.includes('/property_discount_ranges?')) return jsonResponse([]);
      if (href.includes('/bookings?') && (!init.method || init.method === 'GET')) return jsonResponse([]);
      if (href.includes('/bookings') && init.method === 'POST') {
        inserted = JSON.parse(init.body);
        return jsonResponse([{ id: 'booking-2' }]);
      }
      if (href.includes('/bookings') && init.method === 'PATCH') {
        patched = JSON.parse(init.body);
        return { ok: true, text: async () => '' };
      }
      throw new Error('unexpected fetch ' + href);
    };

    const stripePath = require.resolve('stripe', { paths: [require('path').join(__dirname, '../netlify/functions')] });
    require.cache[stripePath] = {
      id: stripePath,
      filename: stripePath,
      loaded: true,
      exports: function StripeMock() {
        return {
          checkout: {
            sessions: {
              create: async (payload) => {
                stripeAmount = payload.line_items[0].price_data.unit_amount;
                return { id: 'cs_test', url: 'https://stripe.test/checkout', amount_total: stripeAmount };
              },
            },
          },
        };
      },
    };

    delete require.cache[require.resolve('../netlify/functions/create-booking-checkout')];
    const { handler } = require('../netlify/functions/create-booking-checkout');
    const res = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        guest_name: 'Pat Guest',
        guest_email: 'pat@example.com',
        property_id: 'p2',
        check_in: '2026-09-10',
        check_out: '2026-09-12',
        num_guests: 2,
      }),
    });
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).booking_id, 'booking-2');
    assert.equal(inserted.property_id, 'p2');
    assert.equal(inserted.amount_paid_cents, 36000);
    assert.equal(stripeAmount, 36000);
    assert.equal(patched.amount_paid_cents, 36000);
  });
});

function jsonResponse(data) {
  return {
    ok: true,
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}
