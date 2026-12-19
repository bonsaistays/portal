/**
 * Bonsai Stays — unanswered guest message alerts
 * Netlify scheduled function (every 10 minutes, see netlify.toml).
 *
 * Finds guest messages (messages.sender = 'guest') that have had no reply from the team
 * (any later message from someone other than the guest) for UNANSWERED_MINUTES, and emails
 * ONE digest to the team listing who is waiting. Each unanswered message is only alerted once
 * (tracked in the message_alerts table — see supabase/message-alerts.sql).
 *
 * Env vars:
 *   SUPABASE_SERVICE_KEY, RESEND_API_KEY            (same as the order emails)
 *   MESSAGE_NOTIFY_EMAIL         optional, default info@bonsaistays.com
 *   ALERT_FROM_EMAIL             optional, default "Bonsai Stays Alerts <alerts@bonsaistays.com>"
 *   UNANSWERED_MINUTES           optional, how long to wait before alerting (default 15)
 *   UNANSWERED_LOOKBACK_HOURS    optional, ignore messages older than this (default 24)
 */

const lib = require('./lib/orders');

const deps = { supabase: lib.supabase, sendEmail: lib.sendEmail, now: () => Date.now() };

const waited = (ms) => {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}`;
  return `${Math.floor(h / 24)} d${h % 24 ? ' ' + (h % 24) + ' h' : ''}`;
};

const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

function buildEmail(items, now) {
  const portal = (id) => `${lib.SITE}/portal/booking.html?id=${encodeURIComponent(id)}`;
  const first = items[0];
  const subject = items.length === 1
    ? `Guest waiting for a reply: ${first.guest}${first.property ? ' @ ' + first.property : ''}`
    : `${items.length} guests are waiting for a reply`;

  const blocks = items.map((it) => {
    const shown = it.messages.slice(0, 3);
    const more = it.messages.length - shown.length;
    return `<div style="border:1px solid #E6E1D6;border-radius:10px;padding:16px 18px;margin:0 0 16px;">
<p style="margin:0 0 2px;font-size:15px;font-weight:700;">${lib.esc(it.guest)}</p>
<p style="margin:0 0 10px;font-size:13px;color:#6B6B66;">${lib.esc(it.property || 'Property not set')} · waiting <strong style="color:#B42318;">${lib.esc(waited(now - it.oldest))}</strong></p>
${shown.map((m) => `<p style="margin:0 0 6px;padding:8px 12px;background:#F5F3EF;border-radius:8px;font-size:14px;line-height:1.5;">${lib.esc(clip(m.content, 400))}</p>`).join('')}
${more > 0 ? `<p style="margin:0 0 6px;font-size:12px;color:#6B6B66;">+ ${more} more message${more === 1 ? '' : 's'}</p>` : ''}
<p style="margin:10px 0 0;"><a href="${lib.esc(portal(it.booking_id))}" style="display:inline-block;background:#2C4A1E;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:13px;padding:10px 20px;border-radius:8px;">Reply in portal</a></p>
</div>`;
  }).join('');

  const html = lib.layout(items.length === 1 ? 'A guest is waiting for a reply' : `${items.length} guests are waiting for a reply`,
    `<p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#444;">These guest messages haven't had a reply yet.</p>${blocks}
<p style="margin:8px 0 0;font-size:12px;color:#6B6B66;">You'll only be emailed once per unanswered message. <a href="${lib.SITE}/portal/inbox.html" style="color:#2C4A1E;">Open the full inbox</a></p>`);

  const text = items.map((it) => [
    `${it.guest}${it.property ? ' @ ' + it.property : ''} — waiting ${waited(now - it.oldest)}`,
    ...it.messages.slice(0, 3).map((m) => `  "${clip(m.content, 300)}"`),
    `  Reply: ${portal(it.booking_id)}`,
  ].join('\n')).join('\n\n');

  return { subject, html, text };
}

exports.handler = async () => {
  const waitMin = Number(process.env.UNANSWERED_MINUTES) || 15;
  const lookbackH = Number(process.env.UNANSWERED_LOOKBACK_HOURS) || 24;
  const now = deps.now();
  const cutoff = new Date(now - waitMin * 60000).toISOString();
  const since = new Date(now - lookbackH * 3600000).toISOString();
  const reply = (body) => ({ statusCode: 200, body: JSON.stringify(body) });

  try {
    const sb = deps.supabase();

    const g = await sb.from('messages').select('id, booking_id, content, created_at')
      .eq('sender', 'guest').gte('created_at', since).lte('created_at', cutoff)
      .order('created_at', { ascending: true });
    if (g.error) throw new Error('messages: ' + g.error.message);
    const guestMsgs = (g.data || []).filter((m) => m.booking_id);
    if (!guestMsgs.length) return reply({ checked: 0, alerted: 0 });

    const bookingIds = [...new Set(guestMsgs.map((m) => String(m.booking_id)))];

    // Any later message from the team (anyone who isn't the guest) counts as a reply.
    const r = await sb.from('messages').select('booking_id, created_at')
      .neq('sender', 'guest').in('booking_id', bookingIds).gte('created_at', since);
    if (r.error) throw new Error('replies: ' + r.error.message);
    const lastReply = {};
    (r.data || []).forEach((m) => {
      const t = Date.parse(m.created_at), k = String(m.booking_id);
      if (!lastReply[k] || t > lastReply[k]) lastReply[k] = t;
    });

    const unanswered = {};
    guestMsgs.forEach((m) => {
      const k = String(m.booking_id);
      if (lastReply[k] && Date.parse(m.created_at) < lastReply[k]) return;
      (unanswered[k] = unanswered[k] || []).push(m);
    });
    const waiting = Object.keys(unanswered);
    if (!waiting.length) return reply({ checked: bookingIds.length, alerted: 0 });

    // Skip conversations we've already emailed about for this same unanswered message.
    const a = await sb.from('message_alerts').select('booking_id, message_id').in('booking_id', waiting);
    if (a.error) throw new Error('message_alerts: ' + a.error.message);
    const done = {};
    (a.data || []).forEach((x) => { done[String(x.booking_id)] = String(x.message_id); });
    const fresh = waiting.filter((k) => done[k] !== String(unanswered[k][0].id));
    if (!fresh.length) return reply({ checked: bookingIds.length, alerted: 0 });

    const b = await sb.from('bookings').select('id, guest_name, properties(name)').in('id', fresh);
    const info = {};
    (b.data || []).forEach((x) => { info[String(x.id)] = x; });

    const items = fresh.map((k) => ({
      booking_id: k,
      guest: (info[k] && info[k].guest_name) || 'A guest',
      property: info[k] && info[k].properties && info[k].properties.name,
      messages: unanswered[k],
      oldest: Date.parse(unanswered[k][0].created_at),
    })).sort((x, y) => x.oldest - y.oldest);

    const email = buildEmail(items, now);
    const sent = await deps.sendEmail({
      to: process.env.MESSAGE_NOTIFY_EMAIL || lib.notifyAddress(),
      from: process.env.ALERT_FROM_EMAIL || 'Bonsai Stays Alerts <alerts@bonsaistays.com>',
      ...email,
    });
    if (sent && sent.skipped) return reply({ alerted: 0, note: 'email service not configured; will retry' });

    const up = await sb.from('message_alerts').upsert(
      fresh.map((k) => ({ booking_id: k, message_id: String(unanswered[k][0].id), alerted_at: new Date(now).toISOString() })),
      { onConflict: 'booking_id' });
    if (up.error) console.error('Could not record alerts (may re-alert next run):', up.error.message);

    return reply({ alerted: fresh.length });
  } catch (e) {
    console.error('unanswered-messages error:', e.message);
    return { statusCode: 500, body: JSON.stringify({ error: e.message }) };
  }
};

exports._deps = deps;
exports._buildEmail = buildEmail;
