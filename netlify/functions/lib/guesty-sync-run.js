/**
 * Fetch Guesty reservations and upsert them into bookings.
 * dryRun returns counts only — never guest names, emails, or phones.
 */

const { createClient } = require('@supabase/supabase-js');
const {
  getGuestyOpenApiToken,
  searchUpcomingReservations,
} = require('./guesty-openapi');
const { mapReservationToBooking, listingIdOf } = require('./guesty-map');
const {
  findMatchingBooking,
  planBookingWrite,
  emptyFieldCounts,
} = require('./guesty-match');
const { maybeSendGuestLinkEmail } = require('./guest-link-email');

const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';

function serviceKey() {
  return process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
}

function adminClient() {
  const key = serviceKey();
  if (!key) return null;
  return createClient(SB_URL, key, { auth: { persistSession: false } });
}

const BOOKING_SELECT = [
  'id',
  'property_id',
  'guest_name',
  'guest_email',
  'guest_phone',
  'check_in',
  'check_out',
  'num_guests',
  'guests',
  'special_requests',
  'airbnb_confirmation',
  'confirmation_code',
  'pre_arrival_complete',
  'status',
  'total_price',
  'currency',
  'guesty_reservation_id',
  'source',
  'channel',
  'ical_uid',
  'door_code',
  'guest_door_code',
  'seam_access_code_id',
  'manual_override_fields',
  'admin_sync_note',
  'token',
  'guest_link_email_sent_at',
].join(', ');

async function loadProperties(sb) {
  const { data, error } = await sb
    .from('properties')
    .select('id, guesty_listing_id, active')
    .not('guesty_listing_id', 'is', null);
  if (error) throw new Error('Could not load properties');
  return (data || []).filter((p) => p.guesty_listing_id);
}

async function loadBookings(sb) {
  const { data, error } = await sb.from('bookings').select(BOOKING_SELECT);
  if (error) {
    // Columns from the new migration may be absent until it is applied.
    const fallback = await sb.from('bookings').select(
      'id, property_id, guest_name, guest_email, guest_phone, check_in, check_out, num_guests, guests, special_requests, airbnb_confirmation, confirmation_code, pre_arrival_complete, status, total_price, currency, guesty_reservation_id, source, ical_uid, door_code, guest_door_code, seam_access_code_id',
    );
    if (fallback.error) throw new Error('Could not load bookings');
    return fallback.data || [];
  }
  return data || [];
}

function propertyIdForListing(properties, listingId) {
  if (!listingId) return null;
  const hit = properties.find((p) => p.guesty_listing_id === listingId);
  return hit ? hit.id : null;
}

function summarizePlan(counts, plan, matched) {
  if (plan.skippedProtection) counts.skipped_protection += 1;
  if (plan.cancellation) counts.cancellations += 1;
  if (plan.seamFlag) counts.seam_flags += 1;
  if (matched) counts.matched_existing += 1;
  else if (plan.action === 'insert') counts.would_be_new += 1;
  else if (!matched && plan.action === 'skip') counts.skipped += 1;
  if (plan.action === 'skip' && plan.reason === 'incomplete') counts.skipped_incomplete += 1;
  for (const field of plan.filledFields || []) {
    counts.fields_filled[field] = (counts.fields_filled[field] || 0) + 1;
  }
}

async function applyPlan(sb, plan, existing) {
  if (plan.action === 'insert') {
    const { data, error } = await sb.from('bookings').insert(plan.patch).select('id, token, guest_email, guest_link_email_sent_at, status').maybeSingle();
    if (error) throw new Error('Insert failed');
    return data;
  }
  if (plan.action === 'update' && existing?.id) {
    const { error } = await sb.from('bookings').update(plan.patch).eq('id', existing.id);
    if (error) throw new Error('Update failed');
    return {
      ...existing,
      ...plan.patch,
    };
  }
  return existing || null;
}

async function maybeEmailAfterSync(sb, booking) {
  if (!booking?.id) return;
  try {
    await maybeSendGuestLinkEmail(sb, booking);
  } catch {
    console.error('Guest link email failed');
  }
}

/**
 * @param {{ dryRun?: boolean, persistToken?: boolean, listingId?: string|null }} opts
 */
async function runGuestyReservationSync(opts) {
  const dryRun = Boolean(opts?.dryRun);
  const persistToken = dryRun ? false : opts?.persistToken !== false;
  const sb = adminClient();
  if (!sb) throw new Error('Missing SUPABASE_SERVICE_KEY');

  const token = await getGuestyOpenApiToken({ persist: persistToken });
  const properties = await loadProperties(sb);
  let listingIds = properties.map((p) => p.guesty_listing_id);
  if (opts?.listingId) listingIds = listingIds.filter((id) => id === opts.listingId);

  const today = new Date().toISOString().slice(0, 10);
  const reservations = await searchUpcomingReservations({
    listingIds,
    checkoutFrom: today,
    persistToken,
  });

  const bookings = await loadBookings(sb);
  const counts = {
    token_status: token.status,
    reservations_fetched: reservations.length,
    matched_existing: 0,
    would_be_new: 0,
    updated: 0,
    inserted: 0,
    skipped: 0,
    skipped_incomplete: 0,
    skipped_protection: 0,
    cancellations: 0,
    seam_flags: 0,
    fields_filled: emptyFieldCounts(),
    dry_run: dryRun,
  };

  const working = bookings.slice();

  for (const reservation of reservations) {
    const listingId = listingIdOf(reservation);
    const propertyId = propertyIdForListing(properties, listingId);
    const mapped = mapReservationToBooking(reservation, { propertyId, today });
    const { booking } = findMatchingBooking(mapped, working);
    const plan = planBookingWrite(mapped, booking);
    summarizePlan(counts, plan, Boolean(booking));

    if (dryRun) continue;

    if (plan.action === 'insert' || plan.action === 'update') {
      const saved = await applyPlan(sb, plan, booking);
      await maybeEmailAfterSync(sb, saved);
      if (plan.action === 'insert') {
        counts.inserted += 1;
        working.push({ ...plan.patch, id: saved?.id || `new-${mapped.guesty_reservation_id}` });
      } else if (booking) {
        counts.updated += 1;
        Object.assign(booking, plan.patch);
      }
    }
  }

  return counts;
}

async function upsertMappedReservation(sb, reservation, { today } = {}) {
  const properties = await loadProperties(sb);
  const listingId = listingIdOf(reservation);
  const propertyId = propertyIdForListing(properties, listingId);
  const mapped = mapReservationToBooking(reservation, {
    propertyId,
    today: today || new Date().toISOString().slice(0, 10),
  });
  const bookings = await loadBookings(sb);
  const { booking } = findMatchingBooking(mapped, bookings);
  const plan = planBookingWrite(mapped, booking);
  const saved = await applyPlan(sb, plan, booking);
  await maybeEmailAfterSync(sb, saved);
  return {
    action: plan.action,
    matched: Boolean(booking),
    cancellation: plan.cancellation,
    skippedProtection: plan.skippedProtection,
  };
}

module.exports = {
  runGuestyReservationSync,
  upsertMappedReservation,
  loadProperties,
  loadBookings,
  BOOKING_SELECT,
};
