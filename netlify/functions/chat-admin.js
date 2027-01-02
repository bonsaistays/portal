/**
 * Staff inbox API for website live chat.
 * Authorization: Bearer <supabase access token> with admin role.
 *
 * POST { action: 'list' }
 * POST { action: 'thread', id }
 * POST { action: 'reply', id, content }
 * POST { action: 'close', id }
 * POST { action: 'flag', id }
 */

const { requireAdmin } = require('./lib/admin-auth');
const chat = require('./lib/chat');

function staffNameFromUser(user) {
  const meta = user?.user_metadata || {};
  const named = chat.clip(meta.full_name || meta.name || '', 80);
  if (named) return named;
  const email = String(user?.email || '');
  const local = email.split('@')[0];
  return chat.clip(local, 80) || 'Staff';
}

function parseBody(event) {
  try {
    return JSON.parse(event.body || '{}');
  } catch {
    return null;
  }
}

const LIST_COLUMNS = 'id, code, visitor_name, visitor_email, status, needs_human, staff_replied, last_message_at, last_preview, created_at, source';
const LIST_COLUMNS_LEGACY = 'id, code, visitor_name, visitor_email, status, needs_human, staff_replied, last_message_at, last_preview, created_at';

async function listConversations(sb, event) {
  let { data, error } = await sb
    .from('chat_conversations')
    .select(LIST_COLUMNS)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(200);
  if (error && chat.missingSourceColumn(error)) {
    ({ data, error } = await sb
      .from('chat_conversations')
      .select(LIST_COLUMNS_LEGACY)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(200));
  }
  if (error) throw error;
  return chat.json(200, { conversations: data || [] }, event);
}

async function loadThread(sb, id, event) {
  let { data: conversation, error } = await sb
    .from('chat_conversations')
    .select(LIST_COLUMNS)
    .eq('id', id)
    .maybeSingle();
  if (error && chat.missingSourceColumn(error)) {
    ({ data: conversation, error } = await sb
      .from('chat_conversations')
      .select(LIST_COLUMNS_LEGACY)
      .eq('id', id)
      .maybeSingle());
  }
  if (error) throw error;
  if (!conversation) return chat.json(404, { error: 'Conversation not found' }, event);
  const messages = await chat.loadMessages(sb, conversation.id);
  return chat.json(200, { conversation, messages }, event);
}

async function replyToThread(sb, user, id, content, event) {
  const text = chat.sanitizeMessage(content);
  if (!text) return chat.json(400, { error: 'Message required' }, event);
  const { data: conversation } = await sb.from('chat_conversations').select('*').eq('id', id).maybeSingle();
  if (!conversation) return chat.json(404, { error: 'Conversation not found' }, event);
  if (conversation.status !== 'open') return chat.json(409, { error: 'Conversation is closed' }, event);

  const message = await chat.insertMessage(sb, conversation, {
    sender: 'staff',
    content: text,
    staffName: staffNameFromUser(user),
  });
  const messages = await chat.loadMessages(sb, conversation.id);
  return chat.json(200, { message, messages }, event);
}

async function closeThread(sb, id, event) {
  const { data, error } = await sb
    .from('chat_conversations')
    .update({ status: 'closed', updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('id, code, status, needs_human')
    .maybeSingle();
  if (error) throw error;
  if (!data) return chat.json(404, { error: 'Conversation not found' }, event);
  await chat.insertMessage(sb, { id }, { sender: 'system', content: 'This chat was closed by the team.' });
  return chat.json(200, { conversation: data }, event);
}

async function flagThread(sb, id, event) {
  const { data: conversation } = await sb.from('chat_conversations').select('*').eq('id', id).maybeSingle();
  if (!conversation) return chat.json(404, { error: 'Conversation not found' }, event);
  const updated = await chat.flagNeedsHuman(sb, conversation, conversation.last_preview || 'Staff flagged this chat', {
    forceAlert: true,
  });
  return chat.json(200, { conversation: chat.publicConversation(updated) }, event);
}

function restrictCors(response, event) {
  const headers = { ...(response.headers || {}) };
  delete headers['Access-Control-Allow-Origin'];
  delete headers['Access-Control-Allow-Headers'];
  return { ...response, headers: { ...headers, ...chat.corsHeaders(event) } };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return chat.json(204, {}, event);
  if (event.httpMethod !== 'POST') return chat.json(405, { error: 'POST only' }, event);

  const auth = await requireAdmin(event);
  if (!auth.ok) return restrictCors(auth.response, event);

  const body = parseBody(event);
  if (!body) return chat.json(400, { error: 'Invalid JSON' }, event);

  try {
    if (body.action === 'list') return await listConversations(auth.sb, event);
    if (!body.id && body.action !== 'list') return chat.json(400, { error: 'Conversation id required' }, event);
    if (body.action === 'thread') return await loadThread(auth.sb, body.id, event);
    if (body.action === 'reply') return await replyToThread(auth.sb, auth.user, body.id, body.content, event);
    if (body.action === 'close') return await closeThread(auth.sb, body.id, event);
    if (body.action === 'flag') return await flagThread(auth.sb, body.id, event);
    return chat.json(400, { error: 'Unknown action' }, event);
  } catch (e) {
    console.error('chat-admin error', e.message);
    return chat.json(500, { error: 'Chat admin request failed' }, event);
  }
};
