# Push paid portal bookings into Guesty

Paid Bonsai Direct stays on Guesty-linked homes are created in Guesty as `confirmed` reservations so the dates block in Guesty and on Airbnb/VRBO. Unlinked properties keep the previous checkout path.

Apply `supabase/migrations/20261231120000_guesty_booking_push.sql` before relying on the new booking columns. This repo does not apply that migration to production.

## Flow

1. `create-booking-checkout` prices the stay as before. For a property with `guesty_listing_id`, it checks Guesty availability and rejects closed dates with a friendly message.
2. Stripe Checkout collects payment in CAD.
3. `confirm-booking` and/or `stripe-webhook` (`metadata.source = bonsai_booking`) confirm the portal row. Whichever runs first wins; the other is a no-op for confirmation.
4. The Guesty push is queued (`guesty_push_status = pending`) and run in `guesty-push-booking-background`. The guest confirmation page does not wait on Guesty.
5. `guesty-push-retry` runs every 5 minutes, retries with backoff, and emails admins after repeated failures.
6. Quote create uses `GUESTY_RESERVATION_SOURCE` or `Bonsai Direct`, then falls back to `manual` if Guesty rejects the source or returns 400/422. `guesty_push_error` stores the Guesty status and a sanitized response message.

## Guesty Open API endpoints

Cited from [Guesty Open API docs](https://open-api-docs.guesty.com/):

| Step | Method | Path | Docs |
| --- | --- | --- | --- |
| Calendar availability | GET | `/v1/availability-pricing/api/calendar/listings/{id}` | [Retrieve the calendar for a single listing](https://open-api-docs.guesty.com/reference/get_availability-pricing-api-calendar-listings-id) |
| Quote + availability | POST | `/v1/quotes` | [Create a Quote](https://open-api-docs.guesty.com/reference/quotesopenapicontroller_create), [Reservations V3 Booking Flow](https://open-api-docs.guesty.com/docs/reservations-v3-booking-flow) |
| Create guest | POST | `/v1/guests-crud` | [Create guest](https://open-api-docs.guesty.com/reference/guestsopenapicontroller_createguest) |
| Create reservation | POST | `/v1/reservations-v3/quote` | [Create a reservation from quote](https://open-api-docs.guesty.com/reference/reservationsopenapicontroller_createreservation) |
| Read folio | GET | `/v1/guest-folio/invoice-items` | [Get invoice items](https://open-api-docs.guesty.com/reference/getguestfolioinvoiceitems) |
| Match paid total | POST | `/v1/price-adjustments/manual-total-amount` | [Create a total amount price adjustments](https://open-api-docs.guesty.com/reference/priceadjustmentscontroller_createmanualpriceadjustments) |
| List payments | GET | `/v1/payments?reservationId=` | [List reservation payments](https://open-api-docs.guesty.com/reference/paymentsreservationlist) |
| Record Stripe payment | POST | `/v1/payments/record` | [Record offline payment](https://open-api-docs.guesty.com/reference/paymentsrecordedrecord), [Recording an external guest payment](https://open-api-docs.guesty.com/docs/recording-external-guest-payments) |

Quote body uses `listingId`, `checkInDateLocalized`, `checkOutDateLocalized`, `guestsCount`, `numberOfGuests`, `source`, and `ignoreCalendar`/`ignoreTerms`/`ignoreBlocks` = false.

Reservation create uses `status: confirmed`, `guestId` when guest create succeeds, and `originId` = portal booking id.

Financials: after create, the folio total is adjusted on `normalType: AF` so it equals the CAD amount the guest paid (markup, fees, and points discount included). Then `POST /v1/payments/record` records a `CREDIT` payment with a note that Stripe already collected the funds. Processor endpoint `POST /v1/payments` is not used, so Guesty does not charge the guest.

`guesty_reservation_id` and `confirmation_code` are saved immediately after Guesty returns the reservation, before folio/payment calls. Pull sync already matches on `guesty_reservation_id` first.

## Account prerequisites

- Existing Open API credentials (`GUESTY_OPENAPI_CLIENT_ID` / `GUESTY_OPENAPI_CLIENT_SECRET`) with permission to read calendars, create quotes, guests, reservations, price adjustments, and recorded payments.
- Custom source `Bonsai Direct` is optional. If Guesty rejects it, the push falls back to `manual`. After the first successful manual booking, Guesty payment automation can include the `manual` channel if you use automations. Recorded payments stop further automation on that reservation.
- Listings must already be linked with `properties.guesty_listing_id`.
- Stripe webhook endpoint should include `checkout.session.completed` (already used for the shop). Booking sessions are identified by `metadata.source = bonsai_booking`.

## Safe manual end-to-end test

Do **not** run this against a busy listing or without a cancel plan.

1. Apply the migration on a non-production database first if you have one. Production apply is a separate owner step.
2. Pick a Guesty-linked home and a quiet date range at least 60 days out with no owner blocks.
3. Confirm those nights are open in Guesty, Airbnb, and VRBO.
4. Book those dates on https://bonsaistays.com/guests/book.html with a real card (or Stripe test mode on a preview deploy).
5. Confirm the guest success page loads even if Guesty is slow.
6. In the portal booking row, check `guesty_reservation_id`, `confirmation_code`, and `guesty_push_status = pushed`.
7. In Guesty, confirm the reservation is `confirmed`, the folio total matches the Stripe amount, and a recorded payment covers the balance (no pending processor charge).
8. Confirm the same dates now show blocked on Airbnb and VRBO.
9. Cancel the Guesty reservation (and refund Stripe if this was a live charge). Confirm the dates reopen on the channels.
10. If the push fails, leave the portal booking confirmed, inspect `guesty_push_error`, and wait for the retry job or fix credentials/permissions.
