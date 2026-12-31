# Guesty nightly price sync

Portal properties already store `guesty_listing_id`. Linked listings pull Guesty's own calendar nightly price for today through +365 days and save it on `property_calendar_overrides` with `source='guesty'`. The portal markup (for example 10%) still applies on top. Unlinked properties keep the manual calendar.

Do not apply the migration or register the webhook until this change is approved.

## Migration

File: `supabase/migrations/20261231010000_guesty_calendar_price_sync.sql`

```sql
alter table public.properties
  add column if not exists guesty_listing_id text;

alter table public.property_calendar_overrides
  add column if not exists source text;
```

## Environment variables

Reuse the existing Guesty Open API credentials. Do not add a second client id/secret.

Already used:

- `GUESTY_OPENAPI_CLIENT_ID`
- `GUESTY_OPENAPI_CLIENT_SECRET`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`)
- `GUESTY_WEBHOOK_SECRET` (reservation webhook; calendar webhook can fall back to it)

New, set values in Netlify only after go-live:

- `GUESTY_CALENDAR_WEBHOOK_SECRET` — Svix signing secret for the calendar webhook URL
- `GUESTY_CALENDAR_WEBHOOK_TOKEN` — optional secret token in the webhook URL (`?token=`)

## Matching

1. Use `properties.guesty_listing_id` when it is already set.
2. For unlinked properties, fetch Guesty listings and match by normalized name, then address.
3. Auto-link only when exactly one listing matches and that listing is not already claimed.
4. Ambiguous or unmatched properties stay unlinked and keep the manual calendar.

## Webhook registration

Endpoint: `https://bonsaistays.com/.netlify/functions/guesty-calendar-webhook`

Events: `calendar.updated.v2`, `listing.calendar.updated`

Helper (dry-run by default):

```bash
node scripts/guesty-create-calendar-webhook.mjs
```

To create the subscription after approval:

```bash
GUESTY_CALENDAR_WEBHOOK_REGISTER=yes node scripts/guesty-create-calendar-webhook.mjs
```

Then:

1. `GET https://open-api.guesty.com/v1/webhooks-v2/secret?url=<webhook-url>`
2. Store the secret as `GUESTY_CALENDAR_WEBHOOK_SECRET`
3. If you also want URL-token auth, append `?token=` plus `GUESTY_CALENDAR_WEBHOOK_TOKEN`

Guesty signs webhook deliveries with Svix. The handler verifies that signature when those headers are present. If a delivery has no signature headers, it requires the URL token.

## Daily safety re-sync

Scheduled function `guesty-price-sync` runs once a day (`0 7 * * *` UTC) and re-pulls every linked listing.
