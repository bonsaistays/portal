/**
 * Booking-token stay access for guest / member device controls.
 * Looks up the booking and its property devices on the server.
 */

const { adminClient, serviceKey } = require('./admin-auth');

const STAY_BUFFER_MS = 60 * 60 * 1000; // 1 hour before check-in and after check-out
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX = 30;
const rateBuckets = new Map();

function clientIp(event) {
  return (
    event.headers?.['x-nf-client-connection-ip'] ||
    event.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ||
    event.headers?.['client-ip'] ||
    'unknown'
  );
}

function rateLimit(event, scope) {
  const key = `${scope}:${clientIp(event)}`;
  const now = Date.now();
  const bucket = rateBuckets.get(key) || [];
  const recent = bucket.filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  return true;
}

function isCancelled(status) {
  const s = String(status || '').toLowerCase();
  return s === 'cancelled' || s === 'canceled';
}

function inStayWindow(booking, now = new Date()) {
  const checkIn = new Date(booking.check_in).getTime();
  const checkOut = new Date(booking.check_out).getTime();
  if (!Number.isFinite(checkIn) || !Number.isFinite(checkOut)) return false;
  const t = now.getTime();
  return t >= checkIn - STAY_BUFFER_MS && t <= checkOut + STAY_BUFFER_MS;
}

async function loadBookingByToken(token) {
  const sb = adminClient();
  if (!sb) return { error: 'Server not configured', status: 500 };
  if (!token || String(token).trim().length < 16) {
    return { error: 'Booking token required', status: 403 };
  }

  const { data: booking, error } = await sb
    .from('bookings')
    .select('id, property_id, token, check_in, check_out, status, guest_name')
    .eq('token', String(token).trim())
    .maybeSingle();

  if (error || !booking) return { error: 'Invalid booking token', status: 403 };
  if (isCancelled(booking.status)) return { error: 'Booking is cancelled', status: 403 };
  if (!booking.property_id) return { error: 'Booking has no property', status: 403 };
  return { sb, booking };
}

async function propertyDevices(sb, propertyId, deviceType) {
  const { data: rows } = await sb
    .from('property_smart_devices')
    .select('device_id, provider, device_type')
    .eq('property_id', propertyId)
    .eq('device_type', deviceType);

  const devices = Array.isArray(rows) ? rows.filter((d) => d.device_id) : [];

  const { data: property } = await sb
    .from('properties')
    .select('seam_device_id, lock_device_id, lock_type, ecobee_thermostat_id')
    .eq('id', propertyId)
    .maybeSingle();

  if (deviceType === 'lock') {
    const fallbackId = property?.seam_device_id || property?.lock_device_id;
    if (fallbackId && !devices.some((d) => d.device_id === fallbackId)) {
      devices.push({
        device_id: fallbackId,
        provider: property?.lock_type && property.lock_type !== 'code' ? property.lock_type : 'seam',
        device_type: 'lock',
      });
    }
  }

  if (deviceType === 'thermostat' && property?.ecobee_thermostat_id) {
    if (!devices.some((d) => d.device_id === property.ecobee_thermostat_id)) {
      devices.push({
        device_id: property.ecobee_thermostat_id,
        provider: 'ecobee',
        device_type: 'thermostat',
      });
    }
  }

  return { devices, property };
}

function deviceAllowed(devices, clientDeviceId) {
  if (!devices.length) return null;
  if (!clientDeviceId) return devices[0];
  return devices.find((d) => d.device_id === clientDeviceId) || null;
}

async function requireStayAccess(event, token, { requireWindow = true } = {}) {
  if (!serviceKey()) return { error: 'Server not configured', status: 500 };
  const loaded = await loadBookingByToken(token);
  if (loaded.error) return loaded;
  if (requireWindow && !inStayWindow(loaded.booking)) {
    return { error: 'Stay is outside the access window', status: 403 };
  }
  return loaded;
}

module.exports = {
  STAY_BUFFER_MS,
  rateLimit,
  isCancelled,
  inStayWindow,
  loadBookingByToken,
  propertyDevices,
  deviceAllowed,
  requireStayAccess,
};
