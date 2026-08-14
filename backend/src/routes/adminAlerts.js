import express from 'express';
import { logger } from '../utils/logger.js';
import { sendAlertEmail } from '../services/alerts.js';

const router = express.Router();

/**
 * Pure handler exposed for tests. Takes the parsed request shape and
 * an injectable `send` function (defaults to the real sendAlertEmail)
 * so the test can avoid touching any provider config.
 *
 * Returns { status, body } so the wrapper route does not need to be
 * spun up over HTTP for unit coverage.
 */
export async function handleTestSend({ headers = {}, body = {}, env = process.env, send = sendAlertEmail } = {}) {
  const secret = headers['x-scrape-secret'];
  if (!env.SCRAPE_TRIGGER_SECRET || secret !== env.SCRAPE_TRIGGER_SECRET) {
    return { status: 401, body: { error: 'unauthorized' } };
  }

  if (env.ALERTS_EMAIL_ENABLED === 'false') {
    return { status: 200, body: { ok: false, reason: 'ALERT_EMAIL_DISABLED' } };
  }

  const provider = (env.ALERTS_EMAIL_PROVIDER || 'stub').toLowerCase();
  const to =
    (typeof body?.to === 'string' && body.to) ||
    env.ALERTS_TEST_RECIPIENT ||
    env.ALERTS_FROM_EMAIL ||
    null;

  if (!to) {
    return { status: 400, body: { ok: false, error: 'no recipient configured' } };
  }

  try {
    const result = await send({
      to,
      subject: 'PrezzReali alert test',
      body: 'This is a PrezzReali test alert (no real price match). Provider: ' + provider,
    });
    if (!result?.ok) {
      return {
        status: 502,
        body: { ok: false, provider: result?.provider || provider, error: result?.error || 'send failed' },
      };
    }
    return { status: 200, body: { ok: true, provider: result.provider || provider, sentTo: to } };
  } catch (error) {
    logger.error(error, 'admin alerts test-send failed');
    return { status: 500, body: { ok: false, error: 'send failed' } };
  }
}

/**
 * POST /api/admin/alerts/test-send
 * Operator-only smoke endpoint that exercises the configured alert
 * email provider end-to-end. Body: { to?: string }. Default recipient is
 * ALERTS_TEST_RECIPIENT env, then ALERTS_FROM_EMAIL. Auth: x-scrape-secret.
 *
 * Closes G5 — alert email delivery was previously unverifiable in dev.
 */
router.post('/test-send', async (req, res) => {
  const { status, body } = await handleTestSend({ headers: req.headers, body: req.body });
  res.status(status).json(body);
});

export default router;
