const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  WEBHOOK_EVENTS,
  missingEvents,
  isPreviewContext,
  publicWebhookStatus,
} = require('../netlify/functions/lib/guesty-calendar-webhook-setup');
const { loadCalendarWebhookSecret } = require('../netlify/functions/lib/guesty-calendar-webhook-auth');

describe('guesty calendar webhook go-live helpers', () => {
  it('detects missing calendar events on an existing subscription', () => {
    assert.deepEqual(missingEvents({ events: ['calendar.updated.v2'] }), ['listing.calendar.updated']);
    assert.deepEqual(missingEvents({ events: WEBHOOK_EVENTS }), []);
    assert.deepEqual(missingEvents({}), WEBHOOK_EVENTS);
  });

  it('treats deploy previews as skippable for webhook registration', () => {
    const previous = process.env.CONTEXT;
    process.env.CONTEXT = 'deploy-preview';
    assert.equal(isPreviewContext(), true);
    process.env.CONTEXT = 'production';
    assert.equal(isPreviewContext(), false);
    if (previous == null) delete process.env.CONTEXT;
    else process.env.CONTEXT = previous;
  });

  it('returns a public webhook status without secret fields', () => {
    const status = publicWebhookStatus({
      created: true,
      existed: false,
      updated: false,
      stored_secret: true,
      webhook_id: 'wh_1',
      secret: 'whsec_should_not_leak',
    });
    assert.equal(status.created, true);
    assert.equal(status.webhook_id, 'wh_1');
    assert.equal(status.secret, undefined);
    assert.equal(JSON.stringify(status).includes('whsec_'), false);
  });

  it('prefers the dedicated calendar env secret', async () => {
    const previous = process.env.GUESTY_CALENDAR_WEBHOOK_SECRET;
    process.env.GUESTY_CALENDAR_WEBHOOK_SECRET = 'whsec_calendar_env';
    assert.equal(await loadCalendarWebhookSecret(), 'whsec_calendar_env');
    if (previous) process.env.GUESTY_CALENDAR_WEBHOOK_SECRET = previous;
    else delete process.env.GUESTY_CALENDAR_WEBHOOK_SECRET;
  });
});
