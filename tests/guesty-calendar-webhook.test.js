const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { processCalendarWebhook } = require('../netlify/functions/guesty-calendar-webhook');
const { authorizeCalendarWebhook } = require('../netlify/functions/lib/guesty-calendar-webhook-auth');

function sign(secret, rawBody, svixId, ts) {
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  return crypto.createHmac('sha256', key).update(`${svixId}.${ts}.${rawBody}`).digest('base64');
}

describe('guesty calendar webhook handler', () => {
  it('rejects unsigned requests', async () => {
    const res = await processCalendarWebhook({
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({ listingId: 'list_1', dateRange: { start: '2026-08-01', end: '2026-08-02' } }),
    }, {
      authorize: async () => ({ ok: false }),
    });
    assert.equal(res.statusCode, 401);
  });

  it('accepts a valid Svix signature and re-syncs the listing range', async () => {
    const secret = 'whsec_' + Buffer.from('calendar-secret-bytes-1234').toString('base64');
    const rawBody = JSON.stringify({
      event: 'calendar.updated.v2',
      listingId: 'list_1',
      dateRange: { start: '2026-08-01', end: '2026-08-03' },
    });
    const svixId = 'msg_cal_1';
    const ts = String(Math.floor(Date.now() / 1000));
    const previous = process.env.GUESTY_CALENDAR_WEBHOOK_SECRET;
    process.env.GUESTY_CALENDAR_WEBHOOK_SECRET = secret;

    const calls = [];
    const res = await processCalendarWebhook({
      httpMethod: 'POST',
      headers: {
        'svix-id': svixId,
        'svix-timestamp': ts,
        'svix-signature': `v1,${sign(secret, rawBody, svixId, ts)}`,
      },
      body: rawBody,
    }, {
      authorize: authorizeCalendarWebhook,
      createSb: () => ({
        from() {
          return {
            insert: async () => ({ error: null }),
          };
        },
      }),
      sync: async (opts) => {
        calls.push(opts);
        return { upserted: 3, linked: 1 };
      },
    });

    if (previous) process.env.GUESTY_CALENDAR_WEBHOOK_SECRET = previous;
    else delete process.env.GUESTY_CALENDAR_WEBHOOK_SECRET;

    assert.equal(res.statusCode, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].listingId, 'list_1');
    assert.equal(calls[0].startDate, '2026-08-01');
    assert.equal(calls[0].endDate, '2026-08-03');
    assert.equal(JSON.parse(res.body).upserted, 3);
  });

  it('accepts a URL token when Svix headers are absent', async () => {
    const previous = process.env.GUESTY_CALENDAR_WEBHOOK_TOKEN;
    process.env.GUESTY_CALENDAR_WEBHOOK_TOKEN = 'calendar-token-value';
    const auth = await authorizeCalendarWebhook({
      headers: {},
      queryStringParameters: { token: 'calendar-token-value' },
    }, '{}');
    if (previous) process.env.GUESTY_CALENDAR_WEBHOOK_TOKEN = previous;
    else delete process.env.GUESTY_CALENDAR_WEBHOOK_TOKEN;
    assert.equal(auth.ok, true);
    assert.equal(auth.method, 'token');
  });

  it('skips unrelated events', async () => {
    const res = await processCalendarWebhook({
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({ event: 'reservation.created.v2' }),
    }, {
      authorize: async () => ({ ok: true, svixId: null }),
      createSb: () => ({}),
      sync: async () => ({ upserted: 0, linked: 0 }),
    });
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).skipped, 'unhandled event');
  });
});
