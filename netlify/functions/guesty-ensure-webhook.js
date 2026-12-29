/**
 * Ensure the production Guesty webhook exists.
 * Runs on a schedule and can be reused by deploy-succeeded.
 * Logs only status and webhook id. Never logs the signing secret.
 */

const { ensureGuestyWebhook } = require('./lib/guesty-webhook-setup');

async function runEnsure() {
  const result = await ensureGuestyWebhook();
  console.log('guesty webhook ensure', {
    created: result.created,
    existed: result.existed,
    webhook_id: result.webhook_id,
  });
  return result;
}

exports.handler = async () => {
  try {
    const result = await runEnsure();
    return {
      statusCode: 200,
      body: JSON.stringify({
        ok: true,
        created: result.created,
        existed: result.existed,
        webhook_id: result.webhook_id,
      }),
    };
  } catch (e) {
    console.error('guesty webhook ensure failed', e.status || '');
    return { statusCode: 500, body: JSON.stringify({ error: 'Webhook setup failed' }) };
  }
};

exports.runEnsure = runEnsure;
