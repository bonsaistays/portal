/**
 * Bot callback for website live chat.
 * Auth: X-Chat-Bot-Secret or Authorization: Bearer <CHAT_BOT_SECRET>
 *
 * POST { action: 'reply', conversation_id, content }
 * POST { action: 'needs_human', conversation_id }
 *
 * The bot stays silent after a staff member has replied.
 */

const chat = require('./lib/chat');

function botSecretFrom(event) {
  const header = chat.headerValue(event.headers, 'x-chat-bot-secret');
  if (header) return header;
  const auth = chat.headerValue(event.headers, 'authorization');
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return chat.json(204, {}, event);
  if (event.httpMethod !== 'POST') return chat.json(405, { error: 'POST only' }, event);

  const secret = chat.env('CHAT_BOT_SECRET');
  if (!secret) return chat.json(500, { error: 'Bot endpoint not configured' }, event);
  if (!chat.secretsEqual(botSecretFrom(event), secret)) {
    return chat.json(401, { error: 'Unauthorized' }, event);
  }

  const sb = chat.adminClient();
  if (!sb) return chat.json(500, { error: 'Server not configured' }, event);

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return chat.json(400, { error: 'Invalid JSON' }, event);
  }

  const id = body.conversation_id;
  if (!id) return chat.json(400, { error: 'conversation_id required' }, event);

  const { data: conversation } = await sb.from('chat_conversations').select('*').eq('id', id).maybeSingle();
  if (!conversation) return chat.json(404, { error: 'Conversation not found' }, event);
  if (conversation.status !== 'open') return chat.json(409, { error: 'Conversation is closed' }, event);

  try {
    if (body.action === 'needs_human') {
      const updated = await chat.flagNeedsHuman(
        sb,
        conversation,
        conversation.last_preview || 'Bot requested a person',
        { forceAlert: true },
      );
      return chat.json(200, { ok: true, conversation: chat.publicConversation(updated) }, event);
    }

    if (body.action === 'reply') {
      if (conversation.staff_replied) {
        return chat.json(409, { error: 'Staff already replied; bot stays silent' }, event);
      }
      if (conversation.needs_human) {
        return chat.json(409, { error: 'Conversation is waiting for a person' }, event);
      }
      const content = chat.sanitizeMessage(body.content);
      if (!content) return chat.json(400, { error: 'Message required' }, event);
      const message = await chat.insertMessage(sb, conversation, { sender: 'bot', content });
      return chat.json(200, { ok: true, message: chat.publicMessage(message) }, event);
    }

    return chat.json(400, { error: 'Unknown action' }, event);
  } catch (e) {
    console.error('chat-bot error', e.message);
    return chat.json(500, { error: 'Bot request failed' }, event);
  }
};
