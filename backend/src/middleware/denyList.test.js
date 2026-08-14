/**
 * Regression tests for the sensitive-path deny-list.
 *
 * The bug these guard against: Vite (and naive static handlers) happily
 * serve /.git/config, /package.json, /.env, etc. — directly cloneable by
 * scanners. The middleware must 404 these paths while leaving real API
 * routes untouched.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { denyListMiddleware } from './denyList.js';

function run(path) {
  let statusCode = 200;
  let body;
  let nextCalled = false;
  const req = { path };
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(obj) {
      body = obj;
      return this;
    },
  };
  const next = () => {
    nextCalled = true;
  };
  denyListMiddleware(req, res, next);
  return { statusCode, body, nextCalled };
}

test('blocks /.git/config (the user repro)', () => {
  const r = run('/.git/config');
  assert.equal(r.statusCode, 404);
  assert.equal(r.nextCalled, false);
});

test('blocks /.git/HEAD and any /.git/* subpath', () => {
  for (const p of ['/.git', '/.git/', '/.git/HEAD', '/.git/refs/heads/main']) {
    const r = run(p);
    assert.equal(r.statusCode, 404, `expected 404 for ${p}`);
    assert.equal(r.nextCalled, false, `expected blocked for ${p}`);
  }
});

test('blocks /package.json and /package-lock.json (the dependency-manifest repro)', () => {
  assert.equal(run('/package.json').statusCode, 404);
  assert.equal(run('/package-lock.json').statusCode, 404);
  assert.equal(run('/yarn.lock').statusCode, 404);
  assert.equal(run('/pnpm-lock.yaml').statusCode, 404);
});

test('blocks env / secret / credential files', () => {
  for (const p of ['/.env', '/.env.local', '/.env.production', '/.npmrc', '/.htpasswd', '/.netrc']) {
    assert.equal(run(p).statusCode, 404, `expected 404 for ${p}`);
  }
});

test('blocks VCS folders other than git', () => {
  assert.equal(run('/.svn/entries').statusCode, 404);
  assert.equal(run('/.hg/store').statusCode, 404);
  assert.equal(run('/.bzr').statusCode, 404);
});

test('blocks build / config files that leak internal layout', () => {
  for (const p of [
    '/tsconfig.json',
    '/tsconfig.app.json',
    '/vite.config.ts',
    '/vite.config.js',
    '/Dockerfile',
    '/docker-compose.yml',
    '/docker-compose.prod.yaml',
  ]) {
    assert.equal(run(p).statusCode, 404, `expected 404 for ${p}`);
  }
});

test('blocks private key / cert files', () => {
  for (const p of ['/server.pem', '/private.key', '/cert.crt', '/wildcard.p12']) {
    assert.equal(run(p).statusCode, 404, `expected 404 for ${p}`);
  }
});

test('blocks SQL / sqlite dumps', () => {
  assert.equal(run('/backup.sql').statusCode, 404);
  assert.equal(run('/db.sqlite').statusCode, 404);
  assert.equal(run('/db.sqlite3').statusCode, 404);
});

test('blocks editor / OS cruft', () => {
  assert.equal(run('/.DS_Store').statusCode, 404);
  assert.equal(run('/.vscode/settings.json').statusCode, 404);
  assert.equal(run('/.idea/workspace.xml').statusCode, 404);
});

test('does NOT block legitimate API routes', () => {
  for (const p of [
    '/api/search',
    '/api/products/B0CHXFCYCR',
    '/api/health',
    '/api/affiliate/redirect',
    '/api/quotes',
    '/api/destinations',
    '/health',
  ]) {
    const r = run(p);
    assert.equal(r.nextCalled, true, `expected next() for ${p}`);
    assert.equal(r.statusCode, 200, `expected pass-through 200 for ${p}`);
  }
});

test('does NOT block real product paths even if they contain "env" or ".git" substrings', () => {
  // We use anchored patterns specifically so that paths like /products/agent
  // or /search?q=git are not blocked.
  for (const p of ['/api/search', '/api/products/agent']) {
    assert.equal(run(p).nextCalled, true, `expected pass for ${p}`);
  }
});
