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

  it('loads the widget from public nav without editing Tawk.to snippets', () => {
    const nav = fs.readFileSync(path.join(__dirname, '../assets/nav.js'), 'utf8');
    const home = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
    const widget = fs.readFileSync(path.join(__dirname, '../assets/chat-widget.js'), 'utf8');
    assert.match(nav, /chat-widget\.js/);
    assert.match(widget, /left:18px/);
    assert.match(widget, /composerMode === mode/);
    assert.match(home, /embed\.tawk\.to\/6a15e4a761875d1c37232646\/1jpioabv2/);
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
  });

  it('adds a Chats tab to the portal inbox', () => {
    const inbox = fs.readFileSync(path.join(__dirname, '../portal/inbox.html'), 'utf8');
    assert.match(inbox, /data-cat="chat"/);
    assert.match(inbox, /Needs person/);
    assert.match(inbox, /chat-admin/);
  });
});
