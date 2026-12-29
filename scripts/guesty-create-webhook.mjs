#!/usr/bin/env node
/**
 * Create the Guesty Open API webhook subscription for reservation v2 events.
 *
 * DO NOT RUN until Daniel approves go-live.
 * Prints only the HTTP success status and where to fetch the signing secret.
 * Never prints the secret, tokens, or guest data.
 *
 * Required env:
 *   GUESTY_OPENAPI_CLIENT_ID
 *   GUESTY_OPENAPI_CLIENT_SECRET
 *
 * Optional:
 *   GUESTY_WEBHOOK_URL  default https://bonsaistays.com/.netlify/functions/guesty-webhook
 */

import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { getGuestyOpenApiToken, guestyOpenApiRequest } = require('../netlify/functions/lib/guesty-openapi.js');

const webhookUrl = process.env.GUESTY_WEBHOOK_URL
  || 'https://bonsaistays.com/.netlify/functions/guesty-webhook';

async function main() {
  const token = await getGuestyOpenApiToken({ persist: false });
  console.log(`token_status=${token.status}`);

  const { status } = await guestyOpenApiRequest('/webhooks', {
    method: 'POST',
    persistToken: false,
    body: {
      url: webhookUrl,
      events: ['reservation.created.v2', 'reservation.updated.v2'],
    },
  });

  console.log(`webhook_create_status=${status}`);
  console.log('Fetch the signing secret with GET https://open-api.guesty.com/v1/webhooks-v2/secret?url=<webhook-url>');
  console.log('Save that value as Netlify env GUESTY_WEBHOOK_SECRET. Do not paste the secret into logs or chat.');
}

main().catch((err) => {
  console.error(`webhook_create_failed status=${err.status || 'unknown'}`);
  process.exit(1);
});
