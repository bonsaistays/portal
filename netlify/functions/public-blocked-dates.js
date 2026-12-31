/**
 * Public blocked nights from the portal calendar.
 * Returns dates only — never notes, tags, prices, or markup.
 *
 * GET ?property_id=UUID
 * GET ?all=1
 */

const { createClient } = require('@supabase/supabase-js');

const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json',
};

function json(statusCode, body) {
  return { statusCode, headers: CORS, body: JSON.stringify(body) };
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  if (event.httpMethod !== 'GET') return json(405, { error: 'GET only' });
  if (!SB_KEY) return json(500, { error: 'Server not configured' });

  const qs = event.queryStringParameters || {};
  const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });
  const from = new Date();
  from.setUTCDate(from.getUTCDate() - 1);
  const start = from.toISOString().slice(0, 10);

  try {
    if (qs.all === '1') {
      const { data, error } = await sb
        .from('property_calendar_overrides')
        .select('property_id, date')
        .eq('is_blocked', true)
        .gte('date', start);
      if (error) throw error;
      const byProperty = {};
      for (const row of data || []) {
        if (!row?.property_id || !row?.date) continue;
        if (!byProperty[row.property_id]) byProperty[row.property_id] = [];
        byProperty[row.property_id].push(String(row.date).slice(0, 10));
      }
      return json(200, { by_property: byProperty });
    }

    if (!isUuid(qs.property_id)) return json(400, { error: 'property_id required' });

    const { data, error } = await sb
      .from('property_calendar_overrides')
      .select('date')
      .eq('property_id', qs.property_id)
      .eq('is_blocked', true)
      .gte('date', start);
    if (error) throw error;

    return json(200, {
      property_id: qs.property_id,
      blocked_dates: (data || []).map((row) => String(row.date).slice(0, 10)),
    });
  } catch (e) {
    console.error('public-blocked-dates error');
    return json(500, { error: 'Could not load availability' });
  }
};
