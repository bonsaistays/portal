const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { extractSecret, webhookList, WEBHOOK_URL } = require('../netlify/functions/lib/guesty-webhook-setup');
const { loadGuestyWebhookSecret } = require('../netlify/functions/lib/guesty-webhook-secret');

describe('guesty webhook setup helpers', () => {
  it('reads webhook arrays and signing secrets from common shapes', () => {
    assert.equal(webhookList([{ url: WEBHOOK_URL }]).length, 1);
    assert.equal(webhookList({ results: [{ url: WEBHOOK_URL }] }).length, 1);
    assert.equal(extractSecret({ secret: 'whsec_abc' }), 'whsec_abc');
    assert.equal(extractSecret({ key: 'whsec_def' }), 'whsec_def');
    assert.equal(extractSecret('whsec_ghi'), 'whsec_ghi');
  });

  it('prefers the env secret and otherwise returns null without a DB row', async () => {
    const previous = process.env.GUESTY_WEBHOOK_SECRET;
    process.env.GUESTY_WEBHOOK_SECRET = 'whsec_from_env';
    assert.equal(await loadGuestyWebhookSecret(), 'whsec_from_env');
    delete process.env.GUESTY_WEBHOOK_SECRET;
    const previousKey = process.env.SUPABASE_SERVICE_KEY;
    delete process.env.SUPABASE_SERVICE_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    assert.equal(await loadGuestyWebhookSecret(), null);
    if (previous) process.env.GUESTY_WEBHOOK_SECRET = previous;
    if (previousKey) process.env.SUPABASE_SERVICE_KEY = previousKey;
  });
});
