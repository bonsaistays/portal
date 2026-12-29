// seam-devices.js
// Lists all devices connected to your Seam account.
// GET  /.netlify/functions/seam-devices          → all devices
// GET  /.netlify/functions/seam-devices?type=lock → filter by device_type (lock | thermostat | sensor …)
// Auth: admin JWT required.

const { requireAdmin, json } = require('./lib/admin-auth');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return json(204, {});

  const auth = await requireAdmin(event);
  if (!auth.ok) return auth.response;

  const SEAM_API_KEY = process.env.SEAM_API_KEY;

  if (!SEAM_API_KEY) {
    return json(500, { error: 'SEAM_API_KEY not configured in Netlify env vars' });
  }

  const filterType = event.queryStringParameters?.type || null;

  const url = 'https://connect.getseam.com/devices/list';

  let res, data;
  try {
    res  = await fetch(url, { headers: { Authorization: `Bearer ${SEAM_API_KEY}` } });
    data = await res.json();
  } catch (err) {
    return json(502, { error: 'Cannot reach Seam: ' + err.message });
  }

  if (!res.ok) {
    return json(res.status, { error: data?.error?.message || 'Seam request failed' });
  }

  const rawDevices = (data.devices || []).filter(d => {
    if (!filterType || filterType === 'any') return true;
    if (filterType === 'lock') return d.device_type?.includes('lock');
    if (filterType === 'thermostat') return d.device_type?.includes('thermostat') || d.device_type?.includes('ecobee');
    return true;
  });

  const devices = rawDevices.map(d => ({
    device_id:    d.device_id,
    display_name: d.display_name || d.properties?.name || d.device_id,
    device_type:  d.device_type,
    manufacturer: d.properties?.manufacturer || '',
    model:        d.properties?.model || '',
    online:       d.properties?.online ?? null,
    locked:       d.properties?.locked ?? null,
    current_temp_f:    d.properties?.current_climate_setting?.temperature_fahrenheit ?? null,
    current_temp_c:    d.properties?.current_climate_setting?.temperature_celsius ?? null,
  }));

  return json(200, { ok: true, devices });
};
