# Guesty nightly price sync

Portal properties already store `guesty_listing_id`. Linked listings pull Guesty's own calendar nightly price for today through +365 days and save it on `property_calendar_overrides` with `source='guesty'`. The portal markup (for example 10%) still applies on top. Unlinked properties keep the manual calendar.

Go-live is self-service for admins: open a property calendar and click **Sync from Guesty now**. That admin-only call (`/.netlify/functions/guesty-price-sync-now`) runs the full price sync and idempotently registers the calendar webhook.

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

Optional. Not required for go-live, because the signing secret is stored in `integration_tokens` (`provider = guesty_calendar_webhook_secret`, service role only):

- `GUESTY_CALENDAR_WEBHOOK_SECRET` — Svix signing secret override for the calendar webhook URL
- `GUESTY_CALENDAR_WEBHOOK_TOKEN` — optional secret token in the webhook URL (`?token=`). This env var is not set in the current environment, so go-live uses the stored Svix secret.

## Matching

1. Use `properties.guesty_listing_id` when it is already set.
2. For unlinked properties, fetch Guesty listings and match by normalized name, then address.
3. Auto-link only when exactly one listing matches and that listing is not already claimed.
4. Ambiguous or unmatched properties stay unlinked and keep the manual calendar.

## Webhook registration

Endpoint: `https://bonsaistays.com/.netlify/functions/guesty-calendar-webhook`

Events: `calendar.updated.v2`, `listing.calendar.updated`

Preferred path (no laptop secrets):

1. Deploy this follow-up to production.
2. Sign in to the portal as an admin.
3. Open any property calendar and click **Sync from Guesty now**. That calls `/.netlify/functions/guesty-price-sync-now`.
4. The function registers the webhook if needed, fetches the Svix secret, and stores it in Supabase. The calendar webhook handler reads that row on the next delivery. No redeploy is required.

The daily `guesty-price-sync` job also ensures the webhook registration so it can self-heal. Preview deploys skip registration so they cannot create the live subscription.

Guesty signs webhook deliveries with Svix. The handler verifies that signature when those headers are present, using `GUESTY_CALENDAR_WEBHOOK_SECRET` if set, otherwise the stored Supabase secret. If a delivery has no signature headers, it requires `GUESTY_CALENDAR_WEBHOOK_TOKEN` in the URL.

The older laptop script remains available as a dry-run helper, but go-live does not need it.

## Daily safety re-sync

Scheduled function `guesty-price-sync` runs once a day (`0 7 * * *` UTC), ensures the calendar webhook exists, and re-pulls every linked listing. Archived and inactive properties are skipped. A failure on one listing does not stop the others; the admin sync returns HTTP 200 with a per-listing result and a partial-failure list.
