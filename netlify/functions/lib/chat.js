/**
 * Shared website live-chat helpers.
 * Booking chat stays on public.messages. This module is for visitor chat only.
 */

const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';

const MAX_MESSAGE_LEN = 1000;
const MAX_NAME_LEN = 80;
const MAX_EMAIL_LEN = 160;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const VISITOR_MSG_WINDOW_MS = 60 * 1000;
const VISITOR_MSG_LIMIT = 8;
const START_WINDOW_MS = 60 * 60 * 1000;
const START_LIMIT = 5;
const ALERT_COOLDOWN_MS = 2 * 60 * 1000;

const HUMAN_REQUEST_RE = /\b(talk|speak|chat)\s+(to|with)\s+(a\s+)?(person|human|someone|agent|staff|representative)\b|\b(real person|human please|talk to (a )?human|speak to (a )?human|need a person|want a person)\b/i;

function env(name, fallback) {
  if (typeof Netlify !== 'undefined' && Netlify.env && typeof Netlify.env.get === 'function') {
    const value = Netlify.env.get(name);
    if (value) return value;
  }
  return process.env[name] || fallback || '';
}

function serviceKey() {
  return env('SUPABASE_SERVICE_KEY') || env('SUPABASE_SERVICE_ROLE_KEY');
}

function adminClient() {
  const key = serviceKey();
  if (!key) return null;
  return createClient(env('SUPABASE_URL', SB_URL), key, { auth: { persistSession: false } });
}

function allowedChatOrigin(origin) {
  const value = String(origin || '');
  if (value === 'https://bonsaistays.com' || value === 'https://www.bonsaistays.com') return true;
  if (value === 'https://housekeeping-hub.vercel.app') return true;
  return /^https:\/\/housekeeping-hub-[a-z0-9-]+\.vercel\.app$/.test(value);
}

function corsHeaders(event) {
  const origin = headerValue(event && event.headers, 'origin');
  if (!allowedChatOrigin(origin)) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Chat-Token, X-Chat-Bot-Secret',
    Vary: 'Origin',
  };
}

function json(statusCode, body, event) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(event),
    },
    body: statusCode === 204 ? '' : JSON.stringify(body),
  };
}

function isHubOrigin(origin) {
  const value = String(origin || '');
  return value === 'https://housekeeping-hub.vercel.app'
    || /^https:\/\/housekeeping-hub-[a-z0-9-]+\.vercel\.app$/.test(value);
}

function conversationSource(event, body) {
  const origin = headerValue(event && event.headers, 'origin');
  if (isHubOrigin(origin)) return 'hub';
  if (origin === 'https://bonsaistays.com' || origin === 'https://www.bonsaistays.com') return 'website';
  return String(body && body.source || '').toLowerCase() === 'hub' ? 'hub' : 'website';
}

function missingSourceColumn(error) {
  const message = String(error && error.message || '');
  return /source/i.test(message) && /column|schema cache/i.test(message);
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clip(value, max) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max) : text;
}

function firstName(name) {
  return clip(String(name || '').trim().split(/\s+/)[0] || '', 40);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function randomToken() {
  return crypto.randomBytes(24).toString('hex');
}

function randomCode() {
  let out = '';
  const bytes = crypto.randomBytes(4);
  for (let i = 0; i < 4; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

function secretsEqual(provided, secret) {
  const a = Buffer.from(String(provided || ''), 'utf8');
  const b = Buffer.from(String(secret || ''), 'utf8');
  if (!secret || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function headerValue(headers, name) {
  if (!headers) return '';
  const lower = name.toLowerCase();
  const direct = headers[name] ?? headers[lower];
  if (direct != null && direct !== '') {
    return Array.isArray(direct) ? String(direct[0] || '') : String(direct);
  }
  const found = Object.keys(headers).find((key) => key.toLowerCase() === lower);
  if (!found) return '';
  const value = headers[found];
  return Array.isArray(value) ? String(value[0] || '') : String(value || '');
}

function clientIp(event) {
  return headerValue(event.headers, 'x-nf-client-connection-ip')
    || (headerValue(event.headers, 'x-forwarded-for').split(',')[0] || '').trim()
    || 'unknown';
}

function normalizeEmail(email) {
  return clip(String(email || '').toLowerCase(), MAX_EMAIL_LEN);
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function sanitizeMessage(content) {
  return clip(content, MAX_MESSAGE_LEN);
}

function wantsHuman(content) {
  return HUMAN_REQUEST_RE.test(String(content || ''));
}

function parseList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizePhone(value) {
  const digits = String(value || '').replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return digits;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits.startsWith('+') ? digits : `+${digits}`;
}

function staffAllowlist() {
  return parseList(env('STAFF_SMS_NUMBERS')).map(normalizePhone).filter(Boolean);
}

function isAllowedStaffNumber(from) {
  const allowed = staffAllowlist();
  if (!allowed.length) return false;
  return allowed.includes(normalizePhone(from));
}

function staffNameForNumber(from) {
  const numbers = staffAllowlist();
  const names = parseList(env('STAFF_SMS_NAMES'));
  const idx = numbers.indexOf(normalizePhone(from));
  if (names.length === 1) return names[0];
  if (idx >= 0 && names[idx]) return names[idx];
  return names[0] || 'Daniel';
}

function parseSmsReply(body) {
  const text = String(body || '').trim();
  const match = text.match(/^([A-Za-z0-9]{4})\b[:\s,-]*(.*)$/);
  if (match) {
    return { code: match[1].toUpperCase(), message: match[2].trim() || text };
  }
  return { code: null, message: text };
}

function publicMessage(row) {
  return {
    id: row.id,
    sender: row.sender,
    staff_name: row.sender === 'staff' ? (row.staff_name || 'Staff') : null,
    content: row.content,
    created_at: row.created_at,
  };
}

function publicConversation(row) {
  return {
    id: row.id,
    code: row.code,
    status: row.status,
    needs_human: !!row.needs_human,
    visitor_name: row.visitor_name,
  };
}

async function bumpRateLimit(sb, key, windowMs, limit) {
  const now = Date.now();
  const { data } = await sb.from('chat_rate_limits').select('*').eq('key', key).maybeSingle();
  if (!data) {
    const { error } = await sb.from('chat_rate_limits').insert({
      key,
      window_start: new Date(now).toISOString(),
      count: 1,
    });
    if (error && error.code !== '23505') throw error;
    return { ok: true };
  }
  const started = new Date(data.window_start).getTime();
  if (!Number.isFinite(started) || now - started > windowMs) {
    await sb.from('chat_rate_limits').update({
      window_start: new Date(now).toISOString(),
      count: 1,
    }).eq('key', key);
    return { ok: true };
  }
  if (data.count >= limit) return { ok: false };
  await sb.from('chat_rate_limits').update({ count: data.count + 1 }).eq('key', key);
  return { ok: true };
}

async function uniqueCode(sb) {
  for (let i = 0; i < 12; i++) {
    const code = randomCode();
    const { data } = await sb.from('chat_conversations').select('id').eq('code', code).maybeSingle();
    if (!data) return code;
  }
  throw new Error('Could not allocate a chat code');
}

async function loadConversationByToken(sb, token) {
  if (!token || String(token).length < 16) return null;
  const { data } = await sb
    .from('chat_conversations')
    .select('*')
    .eq('visitor_token_hash', hashToken(token))
    .maybeSingle();
  return data || null;
}

async function loadMessages(sb, conversationId, limit) {
  let query = sb
    .from('chat_messages')
    .select('id, sender, staff_name, content, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });
  if (limit) query = query.limit(limit);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function insertMessage(sb, conversation, { sender, content, staffName }) {
  const text = sanitizeMessage(content);
  if (!text) throw new Error('Message required');
  const { data, error } = await sb
    .from('chat_messages')
    .insert({
      conversation_id: conversation.id,
      sender,
      staff_name: sender === 'staff' ? (staffName || 'Staff') : null,
      content: text,
    })
    .select('id, sender, staff_name, content, created_at')
    .single();
  if (error) throw error;

  const patch = {
    last_message_at: data.created_at,
    last_preview: text.slice(0, 180),
    updated_at: new Date().toISOString(),
  };
  if (sender === 'staff') patch.staff_replied = true;
  await sb.from('chat_conversations').update(patch).eq('id', conversation.id);
  return data;
}

async function sendSms({ to, body }) {
  const accountSid = env('TWILIO_ACCOUNT_SID');
  const authToken = env('TWILIO_AUTH_TOKEN');
  const fromNumber = env('TWILIO_FROM_NUMBER');
  if (!accountSid || !authToken || !fromNumber || !to) {
    return { ok: false, error: 'SMS not configured' };
  }
  const twilioUrl = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
  const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  const res = await fetch(twilioUrl, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ From: fromNumber, To: to, Body: body }).toString(),
  });
  const result = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, error: result.message || 'SMS send failed', detail: result };
  return { ok: true, sid: result.sid };
}

function alertSmsBody(conversation, message) {
  const preview = clip(message, 180);
  return [
    'Bonsai chat needs a person',
    `${conversation.visitor_name} (${conversation.code}):`,
    `"${preview}"`,
    'Reply to respond',
  ].join('\n');
}

async function flagNeedsHuman(sb, conversation, message, { forceAlert } = {}) {
  const now = Date.now();
  const last = conversation.last_alerted_at ? new Date(conversation.last_alerted_at).getTime() : 0;
  const shouldAlert = forceAlert || !conversation.needs_human || !last || now - last > ALERT_COOLDOWN_MS;

  const { data, error } = await sb
    .from('chat_conversations')
    .update({
      needs_human: true,
      updated_at: new Date().toISOString(),
      ...(shouldAlert ? { last_alerted_at: new Date(now).toISOString() } : {}),
    })
    .eq('id', conversation.id)
    .select('*')
    .single();
  if (error) throw error;

  if (shouldAlert) {
    const to = env('NOTIFY_PHONE_TO');
    await sendSms({ to, body: alertSmsBody(data, message || data.last_preview || 'Visitor asked for a person') });
  }
  return data;
}

function botPayload(conversation, messages) {
  return {
    conversation_id: conversation.id,
    code: conversation.code,
    visitor_first_name: firstName(conversation.visitor_name),
    messages: (messages || []).slice(-12).map((m) => ({
      sender: m.sender,
      content: m.content,
      created_at: m.created_at,
    })),
  };
}

async function notifyBot(conversation, messages) {
  const url = env('CHAT_BOT_WEBHOOK_URL');
  if (!url) return { skipped: true };
  if (conversation.needs_human || conversation.staff_replied || conversation.status !== 'open') {
    return { skipped: true };
  }
  const payload = botPayload(conversation, messages);
  const headers = { 'Content-Type': 'application/json' };
  const secret = env('CHAT_BOT_SECRET');
  if (secret) headers['X-Chat-Bot-Secret'] = secret;
  try {
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) });
    return { ok: res.ok, status: res.status };
  } catch (e) {
    console.warn('chat bot webhook failed:', e.message);
    return { ok: false, error: e.message };
  }
}

async function findConversationForSms(sb, parsed) {
  if (parsed.code) {
    const { data } = await sb
      .from('chat_conversations')
      .select('*')
      .eq('code', parsed.code)
      .maybeSingle();
    return data || null;
  }
  const { data } = await sb
    .from('chat_conversations')
    .select('*')
    .eq('status', 'open')
    .eq('needs_human', true)
    .order('last_alerted_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  return data || null;
}

module.exports = {
  MAX_MESSAGE_LEN,
  MAX_NAME_LEN,
  MAX_EMAIL_LEN,
  VISITOR_MSG_WINDOW_MS,
  VISITOR_MSG_LIMIT,
  START_WINDOW_MS,
  START_LIMIT,
  env,
  serviceKey,
  adminClient,
  json,
  escapeHtml,
  clip,
  firstName,
  hashToken,
  randomToken,
  randomCode,
  secretsEqual,
  headerValue,
  clientIp,
  normalizeEmail,
  validEmail,
  sanitizeMessage,
  wantsHuman,
  parseList,
  normalizePhone,
  staffAllowlist,
  isAllowedStaffNumber,
  staffNameForNumber,
  parseSmsReply,
  publicMessage,
  publicConversation,
  allowedChatOrigin,
  corsHeaders,
  conversationSource,
  missingSourceColumn,
  bumpRateLimit,
  uniqueCode,
  loadConversationByToken,
  loadMessages,
  insertMessage,
  sendSms,
  alertSmsBody,
  flagNeedsHuman,
  notifyBot,
  botPayload,
  findConversationForSms,
};
