import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

process.env.SKIP_DB = 'true';
process.env.SCRAPE_TRIGGER_SECRET = 'test-secret-pipeline';

const { default: router } = await import('./health.js');
import express from 'express';

const app = express();
app.use('/api/health', router);

let server;
let baseUrl;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://localhost:${server.address().port}/api/health`;
      resolve();
    });
  });
});

after(() => server?.close());

describe('GET /api/health/pipeline auth guard', () => {
  it('returns 401 when x-scrape-secret header is missing', async () => {
    const res = await fetch(`${baseUrl}/pipeline`);
    assert.equal(res.status, 401);
  });

  it('returns 401 when x-scrape-secret is wrong', async () => {
    const res = await fetch(`${baseUrl}/pipeline`, {
      headers: { 'x-scrape-secret': 'wrong-secret' },
    });
    assert.equal(res.status, 401);
  });

  it('returns 200 with expected shape when SKIP_DB=true', async () => {
    const res = await fetch(`${baseUrl}/pipeline`, {
      headers: { 'x-scrape-secret': 'test-secret-pipeline' },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok('generatedAt' in body, 'missing generatedAt');
    assert.ok('catalogSize' in body, 'missing catalogSize');
  });
});
