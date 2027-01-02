/**
 * Website visitor chat API.
 * POST /.netlify/functions/chat
 *   { action: 'start', name, email }
 *   { action: 'send', token, content }
 *   { action: 'poll', token }
 *   { action: 'human', token }
 *
 * Redeploy so preview functions pick up STAFF_SMS_NUMBERS and STAFF_SMS_NAMES.
 *
 * Visitors never receive other guests' data, booking codes, or iCal URLs.
 */

const chat = require('./lib/chat');

function parseBody(event) {
  try {
    return JSON.parse(event.body || '{}');
  } catch {
    return null;
  }
}

function tokenFrom(event, body) {
  return chat.headerValue(event.headers, 'x-chat-token') || (body && body.token) || '';
}

async function startConversation(event, sb, body) {
  const role = chat.clip(body.role, 40);
  const baseName = chat.clip(body.name, chat.MAX_NAME_LEN);
  const name = chat.clip(role ? `${baseName} (${role})` : baseName, chat.MAX_NAME_LEN);
  const email = chat.normalizeEmail(body.email);
  if (!baseName) return chat.json(400, { error: 'Name required' }, event);
  if (!chat.validEmail(email)) return chat.json(400, { error: 'Valid email required' }, event);

  const ip = chat.clientIp(event);
  const limited = await chat.bumpRateLimit(sb, `start:${ip}`, chat.START_WINDOW_MS, chat.START_LIMIT);
  if (!limited.ok) return chat.json(429, { error: 'Please wait before starting another chat' }, event);

  const token = chat.randomToken();
  const code = await chat.uniqueCode(sb);
  const row = {
    code,
    visitor_token_hash: chat.hashToken(token),
    visitor_name: name,
    visitor_email: email,
    status: 'open',
    source: chat.conversationSource(event, body),
  };
  let { data, error } = await sb.from('chat_conversations').insert(row).select('*').single();
  if (error && chat.missingSourceColumn(error)) {
    delete row.source;
    ({ data, error } = await sb.from('chat_conversations').insert(row).select('*').single());
  }
  if (error) {
    console.error('chat start failed', error.message);
    return chat.json(500, { error: 'Could not start chat' }, event);
  }

  await chat.insertMessage(sb, data, {
    sender: 'system',
    content: `Hi ${chat.firstName(name)}, thanks for reaching Bonsai Stays. How can we help?`,
  });

  const messages = await chat.loadMessages(sb, data.id);
  return chat.json(200, {
    token,
    conversation: chat.publicConversation(data),
    messages: messages.map(chat.publicMessage),
  }, event);
}

async function requireConversation(sb, token, event) {
  const conversation = await chat.loadConversationByToken(sb, token);
  if (!conversation) return { error: chat.json(401, { error: 'Chat session not found' }, event) };
  return { conversation };
}

async function pollConversation(sb, token, event) {
  const found = await requireConversation(sb, token, event);
  if (found.error) return found.error;
  const messages = await chat.loadMessages(sb, found.conversation.id);
  return chat.json(200, {
    conversation: chat.publicConversation(found.conversation),
    messages: messages.map(chat.publicMessage),
  }, event);
}

async function sendVisitorMessage(event, sb, token, body) {
  const found = await requireConversation(sb, token, event);
  if (found.error) return found.error;
  let conversation = found.conversation;
  if (conversation.status !== 'open') return chat.json(409, { error: 'This chat is closed' }, event);

  const raw = String(body.content || '').trim();
  if (!raw) return chat.json(400, { error: 'Message required' }, event);
  if (raw.length > chat.MAX_MESSAGE_LEN) {
    return chat.json(400, { error: `Message must be ${chat.MAX_MESSAGE_LEN} characters or fewer` }, event);
  }
  const content = chat.sanitizeMessage(raw);

  const ip = chat.clientIp(event);
  const convLimit = await chat.bumpRateLimit(
    sb,
    `msg:${conversation.id}`,
    chat.VISITOR_MSG_WINDOW_MS,
    chat.VISITOR_MSG_LIMIT,
  );
  const ipLimit = await chat.bumpRateLimit(sb, `msgip:${ip}`, chat.VISITOR_MSG_WINDOW_MS, chat.VISITOR_MSG_LIMIT + 4);
  if (!convLimit.ok || !ipLimit.ok) return chat.json(429, { error: 'Please slow down a moment' }, event);

  await chat.insertMessage(sb, conversation, { sender: 'visitor', content });

  if (chat.wantsHuman(content) || conversation.needs_human) {
    conversation = await chat.flagNeedsHuman(sb, conversation, content, {
      forceAlert: chat.wantsHuman(content) && !conversation.needs_human,
    });
  } else if (!conversation.staff_replied) {
    const messages = await chat.loadMessages(sb, conversation.id);
    await chat.notifyBot(conversation, messages);
  }

  const fresh = await chat.loadConversationByToken(sb, token);
  const messages = await chat.loadMessages(sb, conversation.id);
  return chat.json(200, {
    conversation: chat.publicConversation(fresh || conversation),
    messages: messages.map(chat.publicMessage),
  }, event);
}

async function requestHuman(sb, token, event) {
  const found = await requireConversation(sb, token, event);
  if (found.error) return found.error;
  let conversation = found.conversation;
  if (conversation.status !== 'open') return chat.json(409, { error: 'This chat is closed' }, event);

  await chat.insertMessage(sb, conversation, {
    sender: 'visitor',
    content: 'I would like to talk to a person.',
  });
  conversation = await chat.flagNeedsHuman(sb, conversation, 'Visitor asked for a person', { forceAlert: true });
  const messages = await chat.loadMessages(sb, conversation.id);
  return chat.json(200, {
    conversation: chat.publicConversation(conversation),
    messages: messages.map(chat.publicMessage),
  }, event);
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return chat.json(204, {}, event);
  if (event.httpMethod !== 'POST') return chat.json(405, { error: 'POST only' }, event);

  const sb = chat.adminClient();
  if (!sb) return chat.json(500, { error: 'Server not configured' }, event);

  const body = parseBody(event);
  if (!body) return chat.json(400, { error: 'Invalid JSON' }, event);

  try {
    if (body.action === 'start') return await startConversation(event, sb, body);
    const token = tokenFrom(event, body);
    if (body.action === 'poll') return await pollConversation(sb, token, event);
    if (body.action === 'send') return await sendVisitorMessage(event, sb, token, body);
    if (body.action === 'human') return await requestHuman(sb, token, event);
    return chat.json(400, { error: 'Unknown action' }, event);
  } catch (e) {
    console.error('chat error', e.message);
    return chat.json(500, { error: 'Chat request failed' }, event);
  }
};
