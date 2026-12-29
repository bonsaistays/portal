/**
 * After a production deploy, ensure the Guesty webhook subscription exists.
 * Preview deploys skip this so they cannot create the live subscription.
 */

const { runEnsure } = require('./guesty-ensure-webhook');

exports.handler = async (event) => {
  let payload = {};
  try { payload = JSON.parse(event.body || '{}'); } catch { payload = {}; }
  const deploy = payload.payload || payload.deploy || payload;
  const context = deploy.context || process.env.CONTEXT || '';
  if (context && context !== 'production') {
    console.log('guesty webhook ensure skipped', { context });
    return { statusCode: 200, body: JSON.stringify({ skipped: true }) };
  }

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
