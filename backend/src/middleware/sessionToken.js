import crypto from 'crypto';
import { logger } from '../utils/logger.js';

/**
 * Lightweight session-token middleware to gate scraping of list endpoints.
 *
 * The frontend calls `GET /api/auth/session-token` once at page load and
 * receives a short-lived HMAC token: hex(hmac_sha256(secret, `${ip}:${expiresAt}`)).
 * The token + expiresAt are passed back via the `x-pr-token` and `x-pr-exp`
 * request headers (or `?_t=` and `?_e=` query params for GET requests that
 * cannot easily set headers).
 *
 * Verification:
 *   • expiresAt is unexpired
 *   • expected HMAC matches the received token
 *
 * Reverse-engineerable, but raises the cost for naive scrapers from
 * "one curl" to "implement the token issuance + sign requests" — and the
 * server can rotate the secret weekly.
 *
 * In dev mode (NODE_ENV !== 'production') the middleware allows requests
 * without a token to keep local development frictionless.
 */

const SECRET = process.env.SESSION_TOKEN_SECRET ||
  (process.env.NODE_ENV === 'production'
    ? null  // force a real secret in production
    : 'dev-only-session-secret-change-me');
const TOKEN_TTL_MS = 30 * 60 * 1000;  // 30 minutes — long enough for a browsing session
const SKEW_MS = 30 * 1000;  // 30s clock skew tolerance

function clientIp(req) {
  // Trust the first hop only; harmless because token is also bound to expiry.
  return (req.ip || req.connection?.remoteAddress || '0.0.0.0').toString();
}

export function issueSessionToken(req) {
  if (!SECRET) {
    throw new Error('SESSION_TOKEN_SECRET must be set in production');
  }
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const ip = clientIp(req);
  const token = crypto
    .createHmac('sha256', SECRET)
    .update(`${ip}:${expiresAt}`)
    .digest('hex');
  return { token, expiresAt };
}

export function requireSessionToken(req, res, next) {
  // Dev bypass — never run with no secret in production
  if (!SECRET && process.env.NODE_ENV !== 'production') return next();

  const tokenIn = req.headers['x-pr-token'] || req.query._t;
  const expIn = req.headers['x-pr-exp'] || req.query._e;
  if (!tokenIn || !expIn) {
    return res.status(401).json({ error: 'Session token required' });
  }
  const expiresAt = Number(expIn);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now() - SKEW_MS) {
    return res.status(401).json({ error: 'Session token expired' });
  }
  const ip = clientIp(req);
  const expected = crypto
    .createHmac('sha256', SECRET)
    .update(`${ip}:${expiresAt}`)
    .digest('hex');
  // Constant-time compare to avoid timing oracles
  const aBuf = Buffer.from(String(tokenIn), 'hex');
  const bBuf = Buffer.from(expected, 'hex');
  if (aBuf.length !== bBuf.length || !crypto.timingSafeEqual(aBuf, bBuf)) {
    logger.warn({ ip, path: req.path }, 'Invalid session token');
    return res.status(401).json({ error: 'Invalid session token' });
  }
  return next();
}
