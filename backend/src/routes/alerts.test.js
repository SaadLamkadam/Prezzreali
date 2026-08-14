/**
 * Tests for POST /api/alerts field aliasing.
 *
 * Locks in the backward-compat rule: the route accepts either `asin` or
 * `canonical_product_id` and rejects bodies that supply neither.
 *
 * We test the validation logic extracted into `validateAlertBody` rather than
 * spinning up an HTTP server, consistent with the pattern in products.test.js.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateAlertBody } from './alerts.js';

describe('validateAlertBody — field aliasing', () => {
  it('accepts canonical_product_id field → returns ok', () => {
    const result = validateAlertBody({
      email: 'user@example.com',
      canonical_product_id: 'B0EXAMPLE01',
    });
    assert.equal(result.ok, true);
    assert.equal(result.canonical_product_id, 'B0EXAMPLE01');
  });

  it('accepts asin field as alias → returns ok with canonical_product_id set', () => {
    const result = validateAlertBody({
      email: 'user@example.com',
      asin: 'B0EXAMPLE02',
    });
    assert.equal(result.ok, true);
    assert.equal(result.canonical_product_id, 'B0EXAMPLE02');
  });

  it('returns 400-equivalent when neither canonical_product_id nor asin nor search_query is provided', () => {
    const result = validateAlertBody({ email: 'user@example.com' });
    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
    assert.ok(result.error);
  });

  it('returns 400-equivalent when email is invalid', () => {
    const result = validateAlertBody({ email: 'not-an-email', asin: 'B0EXAMPLE03' });
    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
  });

  it('canonical_product_id takes precedence over asin when both are provided', () => {
    const result = validateAlertBody({
      email: 'user@example.com',
      canonical_product_id: 'B0CANONICAL',
      asin: 'B0ASIN',
    });
    assert.equal(result.ok, true);
    assert.equal(result.canonical_product_id, 'B0CANONICAL');
  });

  it('accepts search_query without any product id', () => {
    const result = validateAlertBody({
      email: 'user@example.com',
      search_query: 'kindle paperwhite',
    });
    assert.equal(result.ok, true);
    assert.equal(result.canonical_product_id, null);
  });
});
