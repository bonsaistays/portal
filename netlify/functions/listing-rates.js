/**
 * Public starting-from nightly rates for listing cards and property pages.
 * Returns guest-facing minimums only. Never markup internals or calendar notes.
 *
 * GET ?property_id=UUID
 * GET ?all=1
 */

const { createClient } = require('@supabase/supabase-js');
const { startingRateForProperty, startingRatesByProperty } = require('./lib/listing-rates');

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

  try {
    if (qs.all === '1') {
      const byProperty = await startingRatesByProperty(sb);
      return json(200, { by_property: byProperty, currency: 'CAD' });
    }

    if (!isUuid(qs.property_id)) return json(400, { error: 'property_id required' });
    const startingFrom = await startingRateForProperty(sb, qs.property_id);
    if (startingFrom == null) return json(404, { error: 'Property not found' });
    return json(200, {
      property_id: qs.property_id,
      starting_from: startingFrom,
      currency: 'CAD',
    });
  } catch (e) {
    console.error('listing-rates error');
    return json(500, { error: 'Could not load rates' });
  }
};
