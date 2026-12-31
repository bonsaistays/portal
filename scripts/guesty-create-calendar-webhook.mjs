#!/usr/bin/env node
/**
 * Register the Guesty calendar webhook for portal nightly prices.
 *
 * DO NOT RUN until Daniel approves go-live.
 * This script is a helper. It does not run as part of deploy.
 * Prints only HTTP status and the public webhook URL. Never prints secrets.
 *
 * Required env (already used by reservation sync):
 *   GUESTY_OPENAPI_CLIENT_ID
 *   GUESTY_OPENAPI_CLIENT_SECRET
 *
 * New env vars to set in Netlify AFTER registration (do not commit values):
 *   GUESTY_CALENDAR_WEBHOOK_SECRET  Svix signing secret for this webhook URL
 *   GUESTY_CALENDAR_WEBHOOK_TOKEN   optional URL token fallback (?token=)
 *
 * Optional:
 *   GUESTY_CALENDAR_WEBHOOK_URL
 *     default https://bonsaistays.com/.netlify/functions/guesty-calendar-webhook
 *
 * Registration steps
 *   1. Apply supabase/migrations/20261231010000_guesty_calendar_price_sync.sql
 *   2. Deploy this branch so the calendar webhook function is live
 *   3. Set GUESTY_CALENDAR_WEBHOOK_TOKEN in Netlify if you want URL-token auth
 *   4. Run this script only after approval:
 *        node scripts/guesty-create-calendar-webhook.mjs
 *   5. Fetch the signing secret:
 *        GET https://open-api.guesty.com/v1/webhooks-v2/secret?url=<webhook-url>
 *   6. Save that value as Netlify env GUESTY_CALENDAR_WEBHOOK_SECRET
 *   7. Confirm GET /.netlify/functions/guesty-calendar-webhook returns ok
 *
 * If a webhook with this URL already exists, update its events instead of
 * creating a duplicate. Recreating a subscription can rotate the secret.
 */

import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { getGuestyOpenApiToken, guestyOpenApiRequest } = require('../netlify/functions/lib/guesty-openapi.js');

const webhookUrl = process.env.GUESTY_CALENDAR_WEBHOOK_URL
  || 'https://bonsaistays.com/.netlify/functions/guesty-calendar-webhook';

const EVENTS = ['calendar.updated.v2', 'listing.calendar.updated'];

function webhookList(data) {
  if (Array.isArray(data)) return data;
  return data?.results || data?.data || data?.webhooks || [];
}

async function main() {
  const token = await getGuestyOpenApiToken({ persist: false });
  console.log(`token_status=${token.status}`);
  console.log(`webhook_url=${webhookUrl}`);
  console.log(`events=${EVENTS.join(',')}`);

  const listed = await guestyOpenApiRequest('/webhooks', { persistToken: false });
  const existing = webhookList(listed.data).find((row) => row && row.url === webhookUrl);
  if (existing) {
    console.log('webhook_already_registered=true');
    console.log('Update events on the existing subscription instead of creating a duplicate.');
    return;
  }

  if (process.env.GUESTY_CALENDAR_WEBHOOK_REGISTER !== 'yes') {
    console.log('dry_run=true');
    console.log('Set GUESTY_CALENDAR_WEBHOOK_REGISTER=yes to POST the subscription.');
    console.log('Then fetch GET /v1/webhooks-v2/secret?url=<webhook-url> and store GUESTY_CALENDAR_WEBHOOK_SECRET.');
    return;
  }

  const { status } = await guestyOpenApiRequest('/webhooks', {
    method: 'POST',
    persistToken: false,
    body: { url: webhookUrl, events: EVENTS },
  });

  console.log(`webhook_create_status=${status}`);
  console.log('Fetch the signing secret with GET https://open-api.guesty.com/v1/webhooks-v2/secret?url=<webhook-url>');
  console.log('Save that value as Netlify env GUESTY_CALENDAR_WEBHOOK_SECRET. Do not paste the secret into logs or chat.');
}

main().catch((err) => {
  console.error(`webhook_create_failed status=${err.status || 'unknown'}`);
  process.exit(1);
});
