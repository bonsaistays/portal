const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('node:fs');
const path = require('node:path');
const chat = require('../netlify/functions/lib/chat');
const twilio = require('../netlify/functions/lib/twilio-signature');

describe('website chat helpers', () => {
  const original = { ...process.env };

  beforeEach(() => {
    process.env.STAFF_SMS_NUMBERS = '+14165550100,+14165550101';
    process.env.STAFF_SMS_NAMES = 'Daniel,Alex';
  });

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in original)) delete process.env[key];
    }
    Object.assign(process.env, original);
  });

  it('escapes HTML in visitor and staff text', () => {
    assert.equal(
      chat.escapeHtml('<img src=x onerror=alert(1)>'),
      '&lt;img src=x onerror=alert(1)&gt;',
    );
  });

  it('caps and trims messages', () => {
    assert.equal(chat.sanitizeMessage('  hello  '), 'hello');
    assert.equal(chat.sanitizeMessage('x'.repeat(1200)).length, chat.MAX_MESSAGE_LEN);
  });

  it('uses only the visitor first name for bot payloads', () => {
    assert.equal(chat.firstName('Ada Lovelace'), 'Ada');
    const payload = chat.botPayload(
      { id: 'c1', code: 'C7K2', visitor_name: 'Ada Lovelace', visitor_email: 'ada@example.com' },
      [{ sender: 'visitor', content: 'Hello', created_at: '2027-01-01T00:00:00Z' }],
    );
    assert.equal(payload.visitor_first_name, 'Ada');
    assert.equal(payload.visitor_email, undefined);
    assert.equal(JSON.stringify(payload).includes('ada@example.com'), false);
  });

  it('detects a visitor asking for a person', () => {
    assert.equal(chat.wantsHuman('Can I talk to a person?'), true);
    assert.equal(chat.wantsHuman('What time is check-in?'), false);
  });

  it('matches SMS replies by leading conversation code', () => {
    assert.deepEqual(chat.parseSmsReply('C7K2 We can help with that'), {
      code: 'C7K2',
      message: 'We can help with that',
    });
    assert.deepEqual(chat.parseSmsReply('On my way'), { code: null, message: 'On my way' });
  });

  it('accepts only allowlisted staff numbers and maps names', () => {
    assert.equal(chat.isAllowedStaffNumber('+1 416 555 0100'), true);
    assert.equal(chat.isAllowedStaffNumber('+14165550999'), false);
    assert.equal(chat.staffNameForNumber('+14165550101'), 'Alex');
  });

  it('defaults the staff SMS name to Daniel', () => {
    delete process.env.STAFF_SMS_NAMES;
    assert.equal(chat.staffNameForNumber('+14165550100'), 'Daniel');
  });

  it('never treats an empty staff allowlist as open', () => {
    process.env.STAFF_SMS_NUMBERS = '';
    assert.equal(chat.isAllowedStaffNumber('+14165550100'), false);
  });

  it('allows only the hub, hub previews, and bonsaistays.com', () => {
    assert.equal(chat.allowedChatOrigin('https://housekeeping-hub.vercel.app'), true);
    assert.equal(chat.allowedChatOrigin('https://housekeeping-hub-git-main-bonsaistays.vercel.app'), true);
    assert.equal(chat.allowedChatOrigin('https://bonsaistays.com'), true);
    assert.equal(chat.allowedChatOrigin('https://evil.example'), false);
    assert.equal(chat.allowedChatOrigin('https://housekeeping-hub.vercel.app.evil.com'), false);
    assert.equal(chat.allowedChatOrigin('http://housekeeping-hub.vercel.app'), false);
    assert.equal(chat.allowedChatOrigin('*'), false);
  });

  it('marks hub origins as hub and does not treat role as auth', () => {
    assert.equal(chat.conversationSource({ headers: { origin: 'https://housekeeping-hub.vercel.app' } }, { source: 'website' }), 'hub');
    assert.equal(chat.conversationSource({ headers: { origin: 'https://bonsaistays.com' } }, { source: 'hub', role: 'admin' }), 'website');
  });
});

describe('twilio signature', () => {
  it('accepts a valid signature and rejects a bad one', () => {
    const authToken = 'test-auth-token';
    const url = 'https://bonsaistays.com/.netlify/functions/chat-sms-inbound';
    const params = { From: '+14165550100', Body: 'C7K2 Hello', To: '+14165550000' };
    const signature = twilio.computeTwilioSignature(authToken, url, params);
    assert.equal(twilio.validateTwilioSignature({ authToken, signature, url, params }), true);
    assert.equal(twilio.validateTwilioSignature({ authToken, signature: 'nope', url, params }), false);
  });

  it('validates a Netlify-style event', () => {
    process.env.TWILIO_AUTH_TOKEN = 'test-auth-token';
    const url = 'https://example.netlify.app/.netlify/functions/chat-sms-inbound';
    const params = { From: '+14165550100', Body: 'Hello' };
    const body = new URLSearchParams(params).toString();
    const signature = twilio.computeTwilioSignature(process.env.TWILIO_AUTH_TOKEN, url, params);
    const result = twilio.validateTwilioEvent({
      headers: {
        host: 'example.netlify.app',
        'x-forwarded-proto': 'https',
        'x-twilio-signature': signature,
      },
      path: '/.netlify/functions/chat-sms-inbound',
      body,
    }, body);
    assert.equal(result.ok, true);
    assert.equal(result.params.Body, 'Hello');
  });
});

describe('website chat files', () => {
  it('keeps the visitor widget under 15 KB', () => {
    const file = path.join(__dirname, '../assets/chat-widget.js');
    const size = fs.statSync(file).size;
    assert.ok(size < 15 * 1024, `widget is ${size} bytes`);
  });

  it('loads the in-house widget and removes Tawk.to from public pages', () => {
    const nav = fs.readFileSync(path.join(__dirname, '../assets/nav.js'), 'utf8');
    const widget = fs.readFileSync(path.join(__dirname, '../assets/chat-widget.js'), 'utf8');
    assert.match(nav, /chat-widget\.js/);
    assert.match(widget, /right:calc\(20px/);
    assert.match(widget, /Questions\? Chat with us/);
    assert.match(widget, /safe-area-inset/);
    assert.match(widget, /composerMode === mode/);
    assert.match(widget, /https:\/\/bonsaistays\.com/);
    assert.match(widget, /data-source/);
    assert.doesNotMatch(widget, /tawk/i);

    const pages = [
      'careers.html',
      'contact.html',
      'guests/about.html',
      'guests/experiences.html',
      'guests/index.html',
      'guests/loyalty.html',
      'guests/markets/collingwood.html',
      'guests/markets/muskoka.html',
      'guests/markets/toronto.html',
      'guests/properties.html',
      'guests/property-detail.html',
      'guests/property.html',
      'index.html',
      'partners/about.html',
      'partners/index.html',
      'partners/quote.html',
      'partners/services.html',
      'portal/guest/index.html',
    ];
    for (const page of pages) {
      const html = fs.readFileSync(path.join(__dirname, '..', page), 'utf8');
      assert.doesNotMatch(html, /tawk\.to|Tawk_API|Tawk\.to/i, page);
      const loadsWidget = /nav\.js/.test(html) || /chat-widget\.js/.test(html);
      assert.equal(loadsWidget, true, `${page} should load the in-house widget`);
    }
  });

  it('stores chat in dedicated tables and does not grant anon select', () => {
    const sql = fs.readFileSync(
      path.join(__dirname, '../supabase/migrations/20270101150000_website_live_chat.sql'),
      'utf8',
    );
    assert.match(sql, /create table if not exists public\.chat_conversations/);
    assert.match(sql, /create table if not exists public\.chat_messages/);
    assert.match(sql, /revoke all on table public\.chat_conversations from public, anon, authenticated/);
    assert.doesNotMatch(sql, /grant select on table public\.chat_conversations to anon/);
    assert.match(sql, /DO NOT apply to production/);
    const sourceSql = fs.readFileSync(
      path.join(__dirname, '../supabase/migrations/20270102010000_chat_conversation_source.sql'),
      'utf8',
    );
    assert.match(sourceSql, /add column if not exists source text/);
    assert.match(sourceSql, /DO NOT apply to production/);
    const chatFn = fs.readFileSync(path.join(__dirname, '../netlify/functions/lib/chat.js'), 'utf8');
    assert.doesNotMatch(chatFn, /Access-Control-Allow-Origin': '\*'/);
  });

  it('adds a Chats tab to the portal inbox', () => {
    const inbox = fs.readFileSync(path.join(__dirname, '../portal/inbox.html'), 'utf8');
    assert.match(inbox, /data-cat="chat"/);
    assert.match(inbox, /Needs person/);
    assert.match(inbox, /chat-admin/);
    assert.match(inbox, /badge-hub/);
    assert.match(inbox, />Hub</);
    assert.match(inbox, /tab !== 'chats'/);
    assert.match(inbox, /hash !== 'chats'/);
  });

  it('returns signed-out admins to the requested portal page after login', () => {
    const guard = fs.readFileSync(path.join(__dirname, '../portal/assets/admin-guard.js'), 'utf8');
    const login = fs.readFileSync(path.join(__dirname, '../portal/index.html'), 'utf8');
    assert.match(guard, /index\.html\?next=/);
    assert.match(guard, /encodeURIComponent/);
    assert.match(login, /safePortalNext/);
    assert.match(login, /startsWith\('\/portal\/'\)/);
    assert.match(login, /includes\('\/\/'\)/);
    assert.match(login, /includes\('\\\\'\)/);
  });
});
