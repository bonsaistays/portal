/**
 * Bonsai Stays — Calendar API
 *
 * GET  ?action=get_month&property_id=X&year=Y&month=M  → overrides + base price
 * GET  ?action=get_fees&property_id=X                  → fee list
 * POST { action:'set_override',   property_id, date, is_blocked, custom_price, note }
 * POST { action:'delete_override', property_id, date }
 * POST { action:'save_fee',       property_id, id?, name, amount, fee_type, is_active }
 * POST { action:'delete_fee',     property_id, id }
 * POST { action:'save_markup',    property_id, markup_percent }  — admin only
 *
 * Auth: Authorization: Bearer <supabase_access_token>
 * Admin: user.app_metadata.role === 'admin'  (set via Supabase SQL — see setup notes)
 * Owner: user must exist in property_owners table for the given property_id
 */

const { createClient } = require('@supabase/supabase-js');

const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;

exports.handler = async (event) => {
  const h = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: h, body: '' };
  if (!['GET', 'POST'].includes(event.httpMethod))
    return { statusCode: 405, headers: h, body: JSON.stringify({ error: 'Method not allowed' }) };

  // ── Auth ─────────────────────────────────────────────────────────────────
  const authHeader = event.headers?.authorization || event.headers?.Authorization || '';
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!jwt) return { statusCode: 401, headers: h, body: JSON.stringify({ error: 'Missing auth token' }) };
  if (!SB_KEY) return { statusCode: 500, headers: h, body: JSON.stringify({ error: 'Server not configured' }) };

  const adminSb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });
  const { data: { user }, error: authErr } = await adminSb.auth.getUser(jwt);
  if (authErr || !user) return { statusCode: 401, headers: h, body: JSON.stringify({ error: 'Invalid token' }) };

  // Admin check: app_metadata role OR ADMIN_EMAILS env var (comma-separated)
  const adminEmails = (process.env.ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  const isAdmin = user.app_metadata?.role === 'admin' || adminEmails.includes(user.email?.toLowerCase());

  // ── Parse request ─────────────────────────────────────────────────────────
  let action, property_id, params;
  if (event.httpMethod === 'GET') {
    params = event.queryStringParameters || {};
    action = params.action;
    property_id = params.property_id;
  } else {
    try { params = JSON.parse(event.body || '{}'); }
    catch { return { statusCode: 400, headers: h, body: JSON.stringify({ error: 'Invalid JSON' }) }; }
    action = params.action;
    property_id = params.property_id;
  }

  if (!property_id) return { statusCode: 400, headers: h, body: JSON.stringify({ error: 'property_id required' }) };

  // ── Ownership check ───────────────────────────────────────────────────────
  if (!isAdmin) {
    const { data: own } = await adminSb
      .from('property_owners')
      .select('id')
      .eq('user_id', user.id)
      .eq('property_id', property_id)
      .maybeSingle();
    if (!own) return { statusCode: 403, headers: h, body: JSON.stringify({
      error: 'Access denied',
      debug: {
        user_email: user.email,
        admin_emails_env: process.env.ADMIN_EMAILS || '(not set)',
        is_admin: isAdmin,
        app_meta_role: user.app_metadata?.role || '(none)',
      }
    }) };
  }

  try {
    // ── GET: month overrides ─────────────────────────────────────────────
    if (action === 'get_month') {
      const yr    = parseInt(params.year);
      const mo    = parseInt(params.month);
      const start = `${yr}-${String(mo).padStart(2, '0')}-01`;
      const end   = new Date(yr, mo, 0).toISOString().split('T')[0];

      const [{ data: overrides }, propRes] = await Promise.all([
        adminSb.from('property_calendar_overrides').select('*').eq('property_id', property_id).gte('date', start).lte('date', end),
        adminSb.from('properties').select('price, markup_percent, name, guesty_listing_id, discount_type, discount_value').eq('id', property_id).single(),
      ]);
      let prop = propRes.data;
      if (!prop) {
        const fallback = await adminSb.from('properties').select('price, markup_percent, name, guesty_listing_id').eq('id', property_id).single();
        prop = fallback.data;
      }

      // Bookings — wrapped separately so a missing table doesn't break the whole call
      let bookingsData = [];
      try {
        const { data: bkRows } = await adminSb
          .from('bookings')
          .select('id, check_in, check_out, status, guest_name, source, confirmation_code, total_price, guests, currency')
          .eq('property_id', property_id)
          .neq('status', 'cancelled')
          .lte('check_in', end)
          .gt('check_out', start);
        bookingsData = bkRows || [];
      } catch { /* bookings table may not exist yet */ }

      const bookings = bookingsData.map(b => isAdmin ? b : {
        check_in: b.check_in, check_out: b.check_out, source: b.source, status: b.status,
      });

      let discountRanges = [];
      if (isAdmin) {
        const { data: rangeRows } = await adminSb
          .from('property_discount_ranges')
          .select('*')
          .eq('property_id', property_id)
          .order('start_date');
        discountRanges = rangeRows || [];
      }

      return {
        statusCode: 200, headers: h,
        body: JSON.stringify({
          overrides:      overrides || [],
          bookings,
          base_price:     prop?.price || 0,
          markup_percent: isAdmin ? (prop?.markup_percent || 0) : null,
          discount_type: isAdmin ? (prop?.discount_type || null) : null,
          discount_value: isAdmin ? (prop?.discount_value ?? null) : null,
          discount_ranges: isAdmin ? discountRanges : [],
          property_name:  prop?.name || '',
          guesty_listing_id: prop?.guesty_listing_id || null,
          prices_from_guesty: Boolean(prop?.guesty_listing_id),
          is_admin:       isAdmin,
        }),
      };
    }

    // ── GET: fees ─────────────────────────────────────────────────────────
    if (action === 'get_fees') {
      const { data, error } = await adminSb
        .from('property_fees')
        .select('*')
        .eq('property_id', property_id)
        .order('fee_type').order('name');
      if (error) throw error;
      return { statusCode: 200, headers: h, body: JSON.stringify({ fees: data || [], is_admin: isAdmin }) };
    }

    // ── POST: set override ────────────────────────────────────────────────
    if (action === 'set_override') {
      const { date, is_blocked, custom_price, note } = params;
      if (!date) return { statusCode: 400, headers: h, body: JSON.stringify({ error: 'date required' }) };

      const { data: prop } = await adminSb
        .from('properties')
        .select('guesty_listing_id')
        .eq('id', property_id)
        .maybeSingle();
      const linked = Boolean(prop?.guesty_listing_id);

      const { data: existing } = await adminSb
        .from('property_calendar_overrides')
        .select('*')
        .eq('property_id', property_id)
        .eq('date', date)
        .maybeSingle();

      const row = {
        property_id,
        date,
        is_blocked:   !!is_blocked,
        note:         note || null,
        updated_at:   new Date().toISOString(),
      };

      if (linked) {
        // Nightly price is owned by Guesty. Keep the synced amount and source.
        row.custom_price = existing?.custom_price ?? null;
        if (existing?.source) row.source = existing.source;
        else if (existing?.custom_price != null) row.source = 'guesty';
      } else {
        row.custom_price = custom_price != null ? parseFloat(custom_price) : null;
        row.source = row.custom_price != null ? 'manual' : (existing?.source || null);
      }

      let { data, error } = await adminSb
        .from('property_calendar_overrides')
        .upsert(row, { onConflict: 'property_id,date' })
        .select().single();
      if (error && /source/i.test(error.message || '')) {
        const { source, ...withoutSource } = row;
        ({ data, error } = await adminSb
          .from('property_calendar_overrides')
          .upsert(withoutSource, { onConflict: 'property_id,date' })
          .select().single());
      }
      if (error) throw error;
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, override: data }) };
    }

    // ── POST: delete override ────────────────────────────────────────────
    if (action === 'delete_override') {
      const { date } = params;
      const { data: prop } = await adminSb
        .from('properties')
        .select('guesty_listing_id')
        .eq('id', property_id)
        .maybeSingle();

      if (prop?.guesty_listing_id) {
        const { data: existing } = await adminSb
          .from('property_calendar_overrides')
          .select('*')
          .eq('property_id', property_id)
          .eq('date', date)
          .maybeSingle();
        if (existing?.source === 'guesty' || existing?.custom_price != null) {
          const { error } = await adminSb
            .from('property_calendar_overrides')
            .update({
              is_blocked: false,
              note: null,
              updated_at: new Date().toISOString(),
            })
            .eq('property_id', property_id)
            .eq('date', date);
          if (error) throw error;
          return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, kept_guesty_price: true }) };
        }
      }

      const { error } = await adminSb
        .from('property_calendar_overrides')
        .delete()
        .eq('property_id', property_id)
        .eq('date', date);
      if (error) throw error;
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true }) };
    }

    // ── POST: save fee (admin only) ───────────────────────────────────────
    if (action === 'save_fee') {
      if (!isAdmin) return { statusCode: 403, headers: h, body: JSON.stringify({ error: 'Admin only' }) };
      const { id, name, amount, fee_type, is_active } = params;
      if (!name || amount == null) return { statusCode: 400, headers: h, body: JSON.stringify({ error: 'name and amount required' }) };
      let res;
      if (id) {
        res = await adminSb.from('property_fees')
          .update({ name, amount: parseFloat(amount), fee_type, is_active: is_active ?? true })
          .eq('id', id).eq('property_id', property_id).select().single();
      } else {
        res = await adminSb.from('property_fees')
          .insert({ property_id, name, amount: parseFloat(amount), fee_type, is_active: is_active ?? true })
          .select().single();
      }
      if (res.error) throw res.error;
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, fee: res.data }) };
    }

    // ── POST: delete fee (admin only) ────────────────────────────────────
    if (action === 'delete_fee') {
      if (!isAdmin) return { statusCode: 403, headers: h, body: JSON.stringify({ error: 'Admin only' }) };
      const { id } = params;
      const { error } = await adminSb.from('property_fees').delete().eq('id', id).eq('property_id', property_id);
      if (error) throw error;
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true }) };
    }

    // ── POST: save property discount (admin only) ────────────────────────
    if (action === 'save_discount') {
      if (!isAdmin) return { statusCode: 403, headers: h, body: JSON.stringify({ error: 'Admin only' }) };
      const type = params.discount_type ? String(params.discount_type).toLowerCase() : null;
      const value = params.discount_value == null || params.discount_value === '' ? null : parseFloat(params.discount_value);
      if (type && type !== 'percent' && type !== 'flat') {
        return { statusCode: 400, headers: h, body: JSON.stringify({ error: 'discount_type must be percent or flat' }) };
      }
      const { error } = await adminSb.from('properties')
        .update({
          discount_type: type && value != null ? type : null,
          discount_value: type && value != null ? value : null,
        })
        .eq('id', property_id);
      if (error) throw error;
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true }) };
    }

    // ── POST: save date-range discount (admin only) ──────────────────────
    if (action === 'save_discount_range') {
      if (!isAdmin) return { statusCode: 403, headers: h, body: JSON.stringify({ error: 'Admin only' }) };
      const { id, start_date, end_date, discount_type, discount_value, label } = params;
      const type = String(discount_type || '').toLowerCase();
      if (!start_date || !end_date || (type !== 'percent' && type !== 'flat') || discount_value == null) {
        return { statusCode: 400, headers: h, body: JSON.stringify({ error: 'start_date, end_date, discount_type and discount_value required' }) };
      }
      if (end_date < start_date) {
        return { statusCode: 400, headers: h, body: JSON.stringify({ error: 'end_date must be on or after start_date' }) };
      }
      const row = {
        property_id,
        start_date,
        end_date,
        discount_type: type,
        discount_value: parseFloat(discount_value),
        label: label || null,
        updated_at: new Date().toISOString(),
      };
      let res;
      if (id) {
        res = await adminSb.from('property_discount_ranges').update(row).eq('id', id).eq('property_id', property_id).select().single();
      } else {
        res = await adminSb.from('property_discount_ranges').insert(row).select().single();
      }
      if (res.error) throw res.error;
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true, range: res.data }) };
    }

    // ── POST: delete date-range discount (admin only) ────────────────────
    if (action === 'delete_discount_range') {
      if (!isAdmin) return { statusCode: 403, headers: h, body: JSON.stringify({ error: 'Admin only' }) };
      const { id } = params;
      const { error } = await adminSb.from('property_discount_ranges').delete().eq('id', id).eq('property_id', property_id);
      if (error) throw error;
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true }) };
    }

    // ── POST: save markup (admin only) ───────────────────────────────────
    if (action === 'save_markup') {
      if (!isAdmin) return { statusCode: 403, headers: h, body: JSON.stringify({ error: 'Admin only' }) };
      const { markup_percent } = params;
      const { error } = await adminSb.from('properties')
        .update({ markup_percent: parseFloat(markup_percent) || 0 })
        .eq('id', property_id);
      if (error) throw error;
      return { statusCode: 200, headers: h, body: JSON.stringify({ ok: true }) };
    }

    return { statusCode: 400, headers: h, body: JSON.stringify({ error: `Unknown action: ${action}` }) };

  } catch (e) {
    console.error('calendar-api error:', e.message);
    return { statusCode: 500, headers: h, body: JSON.stringify({ error: e.message }) };
  }
};
