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

async function listConversations(sb) {
  const { data, error } = await sb
    .from('chat_conversations')
    .select('id, code, visitor_name, visitor_email, status, needs_human, staff_replied, last_message_at, last_preview, created_at')
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(200);
  if (error) throw error;
  return chat.json(200, { conversations: data || [] });
}

async function loadThread(sb, id) {
  const { data: conversation, error } = await sb
    .from('chat_conversations')
    .select('id, code, visitor_name, visitor_email, status, needs_human, staff_replied, last_message_at, last_preview, created_at')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!conversation) return chat.json(404, { error: 'Conversation not found' });
  const messages = await chat.loadMessages(sb, conversation.id);
  return chat.json(200, { conversation, messages });
}

async function replyToThread(sb, user, id, content) {
  const text = chat.sanitizeMessage(content);
  if (!text) return chat.json(400, { error: 'Message required' });
  const { data: conversation } = await sb.from('chat_conversations').select('*').eq('id', id).maybeSingle();
  if (!conversation) return chat.json(404, { error: 'Conversation not found' });
  if (conversation.status !== 'open') return chat.json(409, { error: 'Conversation is closed' });

  const message = await chat.insertMessage(sb, conversation, {
    sender: 'staff',
    content: text,
    staffName: staffNameFromUser(user),
  });
  const messages = await chat.loadMessages(sb, conversation.id);
  return chat.json(200, { message, messages });
}

async function closeThread(sb, id) {
  const { data, error } = await sb
    .from('chat_conversations')
    .update({ status: 'closed', updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('id, code, status, needs_human')
    .maybeSingle();
  if (error) throw error;
  if (!data) return chat.json(404, { error: 'Conversation not found' });
  await chat.insertMessage(sb, { id }, { sender: 'system', content: 'This chat was closed by the team.' });
  return chat.json(200, { conversation: data });
}

async function flagThread(sb, id) {
  const { data: conversation } = await sb.from('chat_conversations').select('*').eq('id', id).maybeSingle();
  if (!conversation) return chat.json(404, { error: 'Conversation not found' });
  const updated = await chat.flagNeedsHuman(sb, conversation, conversation.last_preview || 'Staff flagged this chat', {
    forceAlert: true,
  });
  return chat.json(200, { conversation: chat.publicConversation(updated) });
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return chat.json(204, {});
  if (event.httpMethod !== 'POST') return chat.json(405, { error: 'POST only' });

  const auth = await requireAdmin(event);
  if (!auth.ok) return auth.response;

  const body = parseBody(event);
  if (!body) return chat.json(400, { error: 'Invalid JSON' });

  try {
    if (body.action === 'list') return await listConversations(auth.sb);
    if (!body.id && body.action !== 'list') return chat.json(400, { error: 'Conversation id required' });
    if (body.action === 'thread') return await loadThread(auth.sb, body.id);
    if (body.action === 'reply') return await replyToThread(auth.sb, auth.user, body.id, body.content);
    if (body.action === 'close') return await closeThread(auth.sb, body.id);
    if (body.action === 'flag') return await flagThread(auth.sb, body.id);
    return chat.json(400, { error: 'Unknown action' });
  } catch (e) {
    console.error('chat-admin error', e.message);
    return chat.json(500, { error: 'Chat admin request failed' });
  }
};
