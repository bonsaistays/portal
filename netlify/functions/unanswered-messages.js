/**
 * Bonsai Stays — unanswered guest message alerts
 * Netlify scheduled function (every 10 minutes, see netlify.toml).
 *
 * Finds guest messages (messages.sender = 'guest') that have had no reply from the team
 * (any later message from someone other than the guest) and emails ONE digest to the team.
 *
 *  - Time-sensitive messages (early check-in, late check-out, service/extras requests,
 *    lock-outs and other urgent problems) are alerted after URGENT_MINUTES (default 5),
 *    tagged, and listed first.
 *  - Everything else is alerted after UNANSWERED_MINUTES (default 15).
 *
 * Each unanswered conversation is only alerted once (tracked in message_alerts — see
 * supabase/message-alerts.sql); a new time-sensitive message later triggers a fresh alert.
 *
 * Env vars:
 *   SUPABASE_SERVICE_KEY, RESEND_API_KEY            (same as the order emails)
 *   MESSAGE_NOTIFY_EMAIL         optional, default info@bonsaistays.com
 *   ALERT_FROM_EMAIL             optional, default "Bonsai Stays Alerts <alerts@bonsaistays.com>"
 *   UNANSWERED_MINUTES           optional, normal wait before alerting (default 15)
 *   URGENT_MINUTES               optional, wait for time-sensitive messages (default 5)
 *   UNANSWERED_LOOKBACK_HOURS    optional, ignore messages older than this (default 24)
 */

const lib = require('./lib/orders');

const deps = { supabase: lib.supabase, sendEmail: lib.sendEmail, now: () => Date.now() };

// What counts as time-sensitive. Matches the app's request buttons and free-text asks.
const RULES = [
  { tag: 'Early check-in', re: /early[\s-]*(check[\s-]*in|arriv)|check[\s-]*in[\s-]*(early|earlier)|arrive[\s-]*(early|earlier)|get in early/i },
  { tag: 'Late check-out', re: /late[\s-]*check[\s-]*out|check[\s-]*out[\s-]*(late|later)|(stay|leave)[\s-]*(a bit |a little )?(later|late)/i },
  { tag: 'Request', re: /^\s*(i'?d like to (request|order|add)|service (booking )?request)\b/i },
  { tag: 'Urgent', re: /locked out|can'?t (get in|get into|enter|unlock|open the door)|door code.{0,20}(not|isn'?t|doesn'?t)|no (hot water|heat|power|electricity|water)\b(?!\s*(outlet|plug|bar|strip|bank))|leak|flood|emergency|smoke\b|(there'?s|is|on|house|a) fire\b|fire (alarm|department)/i },
];

function classify(content) {
  const tags = RULES.filter((r) => r.re.test(String(content || ''))).map((r) => r.tag);
  return { tags, priority: tags.length > 0 };
}

const waited = (ms) => {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}`;
  return `${Math.floor(h / 24)} d${h % 24 ? ' ' + (h % 24) + ' h' : ''}`;
};

const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

const day = (d) => {
  const t = Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`);
  return isNaN(t) ? null : new Date(t).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' });
};

function buildEmail(items, now) {
  const portal = (id) => `${lib.SITE}/portal/booking.html?id=${encodeURIComponent(id)}`;
  const urgentCount = items.filter((i) => i.tags.length).length;
  const first = items[0];

  let subject;
  if (items.length === 1) {
    subject = first.tags.length
      ? `Time-sensitive request waiting: ${first.guest} — ${first.tags.join(', ')}`
      : `Guest waiting for a reply: ${first.guest}${first.property ? ' @ ' + first.property : ''}`;
  } else {
    subject = `${items.length} guests are waiting for a reply` + (urgentCount ? ` (${urgentCount} time-sensitive)` : '');
  }

  const chip = (t) => `<span style="display:inline-block;background:#FEF3E2;color:#8A5C0E;border:1px solid #E8CC8A;border-radius:999px;font-size:11px;font-weight:700;padding:2px 10px;margin:0 6px 6px 0;">${lib.esc(t)}</span>`;

  const blocks = items.map((it) => {
    const shown = it.messages.slice(0, 3);
    const more = it.messages.length - shown.length;
    const stay = [it.check_in && `Arrives ${day(it.check_in)}`, it.check_out && `departs ${day(it.check_out)}`].filter(Boolean).join(', ');
    return `<div style="border:1px solid ${it.tags.length ? '#E8CC8A' : '#E6E1D6'};${it.tags.length ? 'border-left:4px solid #C9A45A;' : ''}border-radius:10px;padding:16px 18px;margin:0 0 16px;">
${it.tags.length ? `<div style="margin:0 0 4px;">${it.tags.map(chip).join('')}</div>` : ''}
<p style="margin:0 0 2px;font-size:15px;font-weight:700;">${lib.esc(it.guest)}</p>
<p style="margin:0 0 10px;font-size:13px;color:#6B6B66;">${lib.esc(it.property || 'Property not set')}${stay ? ' · ' + lib.esc(stay) : ''} · waiting <strong style="color:#B42318;">${lib.esc(waited(now - it.oldest))}</strong></p>
${shown.map((m) => `<p style="margin:0 0 6px;padding:8px 12px;background:#F5F3EF;border-radius:8px;font-size:14px;line-height:1.5;">${lib.esc(clip(m.content, 400))}</p>`).join('')}
${more > 0 ? `<p style="margin:0 0 6px;font-size:12px;color:#6B6B66;">+ ${more} more message${more === 1 ? '' : 's'}</p>` : ''}
<p style="margin:10px 0 0;"><a href="${lib.esc(portal(it.booking_id))}" style="display:inline-block;background:#2C4A1E;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:13px;padding:10px 20px;border-radius:8px;">Reply in portal</a></p>
</div>`;
  }).join('');

  const heading = items.length === 1
    ? (first.tags.length ? 'A guest request needs a reply' : 'A guest is waiting for a reply')
    : `${items.length} guests are waiting for a reply`;
  const html = lib.layout(heading,
    `<p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#444;">These guest messages haven't had a reply yet${urgentCount ? ' — time-sensitive requests are listed first' : ''}.</p>${blocks}
<p style="margin:8px 0 0;font-size:12px;color:#6B6B66;">You'll only be emailed once per unanswered conversation. <a href="${lib.SITE}/portal/inbox.html" style="color:#2C4A1E;">Open the full inbox</a></p>`);

  const text = items.map((it) => [
    `${it.tags.length ? '[' + it.tags.join(', ') + '] ' : ''}${it.guest}${it.property ? ' @ ' + it.property : ''} — waiting ${waited(now - it.oldest)}`,
    ...it.messages.slice(0, 3).map((m) => `  "${clip(m.content, 300)}"`),
    `  Reply: ${portal(it.booking_id)}`,
  ].join('\n')).join('\n\n');

  return { subject, html, text };
}

exports.handler = async () => {
  const waitMin = Number(process.env.UNANSWERED_MINUTES) || 15;
  const urgentMin = Math.min(Number(process.env.URGENT_MINUTES) || 5, waitMin);
  const lookbackH = Number(process.env.UNANSWERED_LOOKBACK_HOURS) || 24;
  const now = deps.now();
  const earliestCutoff = new Date(now - urgentMin * 60000).toISOString();
  const since = new Date(now - lookbackH * 3600000).toISOString();
  const reply = (body) => ({ statusCode: 200, body: JSON.stringify(body) });

  try {
    const sb = deps.supabase();

    const g = await sb.from('messages').select('id, booking_id, content, created_at')
      .eq('sender', 'guest').gte('created_at', since).lte('created_at', earliestCutoff)
      .order('created_at', { ascending: true });
    if (g.error) throw new Error('messages: ' + g.error.message);

    // A message is "due" once it has waited long enough for its kind.
    const due = (g.data || []).filter((m) => m.booking_id).map((m) => ({ ...m, ...classify(m.content) }))
      .filter((m) => (now - Date.parse(m.created_at)) >= (m.priority ? urgentMin : waitMin) * 60000);
    if (!due.length) return reply({ alerted: 0 });

    const bookingIds = [...new Set(due.map((m) => String(m.booking_id)))];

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
    due.forEach((m) => {
      const k = String(m.booking_id);
      if (lastReply[k] && Date.parse(m.created_at) < lastReply[k]) return;
      (unanswered[k] = unanswered[k] || []).push(m);
    });
    const waiting = Object.keys(unanswered);
    if (!waiting.length) return reply({ alerted: 0 });

    // One key per conversation state: the oldest unanswered message, plus the newest time-sensitive
    // one. A new time-sensitive message changes the key (fresh alert); plain follow-ups do not.
    const keyOf = (k) => {
      const list = unanswered[k];
      const pri = list.filter((m) => m.priority);
      return String(list[0].id) + (pri.length ? `|p${pri[pri.length - 1].id}` : '');
    };

    const a = await sb.from('message_alerts').select('booking_id, message_id').in('booking_id', waiting);
    if (a.error) throw new Error('message_alerts: ' + a.error.message);
    const done = {};
    (a.data || []).forEach((x) => { done[String(x.booking_id)] = String(x.message_id); });
    const fresh = waiting.filter((k) => done[k] !== keyOf(k));
    if (!fresh.length) return reply({ alerted: 0 });

    const b = await sb.from('bookings').select('id, guest_name, check_in, check_out, properties(name)').in('id', fresh);
    const info = {};
    (b.data || []).forEach((x) => { info[String(x.id)] = x; });

    const items = fresh.map((k) => {
      const tags = [...new Set(unanswered[k].flatMap((m) => m.tags))];
      return {
        booking_id: k,
        guest: (info[k] && info[k].guest_name) || 'A guest',
        property: info[k] && info[k].properties && info[k].properties.name,
        check_in: info[k] && info[k].check_in,
        check_out: info[k] && info[k].check_out,
        messages: unanswered[k],
        tags,
        oldest: Date.parse(unanswered[k][0].created_at),
      };
    }).sort((x, y) => (y.tags.length > 0) - (x.tags.length > 0) || x.oldest - y.oldest);

    const email = buildEmail(items, now);
    const sent = await deps.sendEmail({
      to: process.env.MESSAGE_NOTIFY_EMAIL || lib.notifyAddress(),
      from: process.env.ALERT_FROM_EMAIL || 'Bonsai Stays Alerts <alerts@bonsaistays.com>',
      ...email,
    });
    if (sent && sent.skipped) return reply({ alerted: 0, note: 'email service not configured; will retry' });

    const up = await sb.from('message_alerts').upsert(
      fresh.map((k) => ({ booking_id: k, message_id: keyOf(k), alerted_at: new Date(now).toISOString() })),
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
exports._classify = classify;
