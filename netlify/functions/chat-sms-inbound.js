/**
 * Twilio inbound SMS webhook for website live chat.
 * Validates X-Twilio-Signature. Accepts only STAFF_SMS_NUMBERS.
 *
 * Match:
 *   - If the text starts with a 4-character conversation code, use that thread.
 *   - Otherwise use the most recently alerted open needs_human conversation.
 *
 * Posts the reply as a staff message, then texts the staff sender a confirmation.
 */

const chat = require('./lib/chat');
const twilio = require('./lib/twilio-signature');

function twiml(statusCode) {
  return {
    statusCode,
    headers: { 'Content-Type': 'text/xml' },
    body: '<?xml version="1.0" encoding="UTF-8"?><Response></Response>',
  };
}

async function confirmStaff(to, body) {
  await chat.sendSms({ to, body });
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return twiml(405);

  const rawBody = twilio.rawBodyFromEvent(event);
  const verified = twilio.validateTwilioEvent(event, rawBody);
  if (!verified.ok) {
    console.warn('chat sms rejected: invalid signature');
    return twiml(403);
  }

  const params = verified.params || {};
  const from = params.From || '';
  const text = String(params.Body || '').trim();

  if (!chat.isAllowedStaffNumber(from)) {
    console.warn('chat sms ignored: sender not in STAFF_SMS_NUMBERS');
    return twiml(200);
  }

  const sb = chat.adminClient();
  if (!sb) {
    await confirmStaff(from, 'Chat reply failed: server is not configured.');
    return twiml(200);
  }

  if (!text) {
    await confirmStaff(from, 'Chat reply failed: empty message.');
    return twiml(200);
  }

  try {
    const parsed = chat.parseSmsReply(text);
    const conversation = await chat.findConversationForSms(sb, parsed);
    if (!conversation) {
      await confirmStaff(from, parsed.code
        ? `No chat found for ${parsed.code}.`
        : 'No open chat is waiting for a person.');
      return twiml(200);
    }
    if (conversation.status !== 'open') {
      await confirmStaff(from, `Chat ${conversation.code} is closed.`);
      return twiml(200);
    }

    const reply = chat.sanitizeMessage(parsed.code ? parsed.message : text);
    if (!reply) {
      await confirmStaff(from, `Chat reply failed: add a message after ${conversation.code}.`);
      return twiml(200);
    }

    await chat.insertMessage(sb, conversation, {
      sender: 'staff',
      content: reply,
      staffName: chat.staffNameForNumber(from),
    });
    await confirmStaff(from, `Sent to ${conversation.visitor_name} (${conversation.code}).`);
    return twiml(200);
  } catch (e) {
    console.error('chat sms inbound error', e.message);
    await confirmStaff(from, 'Chat reply failed. Try again from the portal.');
    return twiml(200);
  }
};
