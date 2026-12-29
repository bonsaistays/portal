// generate-access-code.js
// Calls Seam API to create a time-limited PIN code for a smart lock,
// then saves it to the bookings table in Supabase.
// Auth: admin JWT (app_metadata.role = admin), same pattern as orders-admin.

const { requireAdmin, json, serviceKey } = require('./lib/admin-auth');
const { propertyDevices, deviceAllowed, isCancelled } = require('./lib/stay-access');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method Not Allowed' });
  }

  const auth = await requireAdmin(event);
  if (!auth.ok) return auth.response;

  const SEAM_API_KEY = process.env.SEAM_API_KEY;
  if (!SEAM_API_KEY) {
    return json(500, { error: 'SEAM_API_KEY not configured' });
  }
  if (!serviceKey()) {
    return json(500, { error: 'Server not configured' });
  }

  let body;
  try { body = JSON.parse(event.body); } catch {
    return json(400, { error: 'Invalid JSON body' });
  }

  const { device_id, booking_id, guest_name, code } = body;

  if (!device_id || !booking_id) {
    return json(400, { error: 'Missing required fields: device_id, booking_id' });
  }

  const { data: booking, error: bookingErr } = await auth.sb
    .from('bookings')
    .select('id, property_id, guest_name, check_in, check_out, status')
    .eq('id', booking_id)
    .maybeSingle();

  if (bookingErr || !booking) {
    return json(404, { error: 'Booking not found' });
  }
  if (isCancelled(booking.status)) {
    return json(400, { error: 'Cannot create an access code for a cancelled booking.' });
  }
  if (!booking.property_id) {
    return json(400, { error: 'Booking has no property' });
  }

  const { devices } = await propertyDevices(auth.sb, booking.property_id, 'lock');
  const matched = deviceAllowed(devices, device_id);
  if (!matched) {
    return json(403, { error: 'device_id does not belong to this booking\'s property' });
  }

  const checkInDate  = String(booking.check_in || '').slice(0, 10);
  const checkOutDate = String(booking.check_out || '').slice(0, 10);
  const checkInTime  = new Date(checkInDate  + 'T15:00:00Z');
  const checkOutTime = new Date(checkOutDate + 'T23:00:00Z');
  const nowPlus5     = new Date(Date.now() + 5 * 60 * 1000);
  const startsAt     = checkInTime < nowPlus5 ? nowPlus5 : checkInTime;
  const endsAt       = checkOutTime;

  if (endsAt <= new Date()) {
    return json(400, { error: 'Check-out is in the past — cannot create an access code for a completed booking.' });
  }

  const displayName = guest_name || booking.guest_name || '';

  let seamRes, seamData;
  try {
    seamRes = await fetch('https://connect.getseam.com/access_codes/create', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${SEAM_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        device_id: matched.device_id,
        name: `Guest${displayName ? ' - ' + displayName : ''} (${String(booking_id).slice(0, 8)})`,
        starts_at: startsAt.toISOString(),
        ends_at:   endsAt.toISOString(),
        ...(code ? { code } : {}),
      }),
    });
    seamData = await seamRes.json();
  } catch (err) {
    return json(502, { error: 'Cannot reach Seam API: ' + err.message });
  }

  if (!seamRes.ok) {
    return json(seamRes.status, { error: 'Seam error: ' + (seamData?.error?.message || 'request failed') });
  }

  const pin = seamData?.access_code?.code;
  if (!pin) {
    return json(502, { error: 'Seam did not return a PIN code' });
  }

  const { error: saveErr } = await auth.sb
    .from('bookings')
    .update({ door_code: pin })
    .eq('id', booking_id);

  if (saveErr) {
    console.error('Supabase save failed');
  }

  return json(200, { ok: true, pin });
};
