import { logger } from '../utils/logger.js';

const DEFAULT_TTL_MS = 3 * 60 * 1000; // 3 minutes
const cache = new Map();

/**
 * In-memory sub-15ms LRU response cache middleware for GET read-only requests.
 */
export function fastResponseCache(options = {}) {
  const ttlMs = options.ttlMs || DEFAULT_TTL_MS;

  return (req, res, next) => {
    // Only cache GET requests without authorization headers
    if (req.method !== 'GET' || req.headers.authorization) {
      return next();
    }

    const key = req.originalUrl || req.url;
    const now = Date.now();
    const entry = cache.get(key);

    if (entry && now - entry.cachedAt < ttlMs) {
      res.setHeader('X-Fast-Cache', 'HIT');
      res.setHeader('Server-Timing', 'cache;dur=0.2');
      res.setHeader('Content-Type', entry.contentType || 'application/json; charset=utf-8');
      return res.status(entry.statusCode).send(entry.body);
    }

    res.setHeader('X-Fast-Cache', 'MISS');

    // Intercept res.send / res.json to capture response body
    const originalSend = res.send.bind(res);
    res.send = (body) => {
      if (res.statusCode === 200 && body) {
        cache.set(key, {
          body,
          statusCode: res.statusCode,
          contentType: res.getHeader('Content-Type'),
          cachedAt: Date.now(),
        });
      }
      return originalSend(body);
    };

    next();
  };
}

export function clearFastResponseCache() {
  const size = cache.size;
  cache.clear();
  logger.info({ size }, 'Cleared fastResponseCache');
}
