import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import { ProductResolver } from './product-resolver.js';
import { logger } from '../utils/logger.js';

describe('ProductResolver Invariants', () => {
  let resolver;

  beforeEach(() => {
    logger.info = () => {};
    logger.warn = () => {};
    logger.error = () => {};
    logger.debug = () => {};
    resolver = new ProductResolver({ cacheEnabled: false });
  });

  it('never infers availability from partial signals', () => {
    const availability = resolver._determineAvailability(
      {
        availability: '',
        inStock: false,
        outOfStock: false,
        limitedStock: false,
      },
      { canDeliver: null, verificationConfidence: 'unknown' }
    );

    assert.strictEqual(availability, 'restricted');
  });

  it('hard_unavailable never exposes prices', () => {
    const pricing = resolver._calculatePricing(
      { price: { amount: 199, currencyCode: 'EUR' } },
      'hard_unavailable',
      'de'
    );

    assert.strictEqual(pricing.baseOriginal, null);
    assert.strictEqual(pricing.baseEUR, null);
    assert.strictEqual(pricing.shippingEUR, null);
    assert.strictEqual(pricing.totalEUR, null);
  });

  it('all comparisons use EUR canonical prices', async () => {
    resolver.amazonResolver.fetchProduct = async () => ({
      price: { amount: 100, currencyCode: 'GBP' },
      availability: 'In Stock',
      inStock: true,
      outOfStock: false,
      shipsUsingAmazonGlobal: true,
    });
    resolver.maltaChecker.check = async () => ({
      canDeliver: true,
      verificationConfidence: 'high',
      estimatedDays: 7,
    });

    const result = await resolver.resolve('B0DHF4Z89H', 'co.uk', 'MT');
    assert.strictEqual(result.currency_original, 'GBP');
    assert.strictEqual(result.base_price_eur, 115.43);
    assert.ok(typeof result.total_price_eur === 'number');
    assert.ok(result.total_price_eur > result.base_price_eur);
  });

  it('exchange rate date is always present', async () => {
    resolver.amazonResolver.fetchProduct = async () => ({
      price: { amount: 199, currencyCode: 'EUR' },
      availability: 'In Stock',
      inStock: true,
      outOfStock: false,
      shipsUsingAmazonGlobal: true,
    });
    resolver.maltaChecker.check = async () => ({
      canDeliver: true,
      verificationConfidence: 'high',
      estimatedDays: 5,
    });

    const result = await resolver.resolve('B0DHF4Z89H', 'de', 'MT');
    assert.ok(result.exchange_rate_date);
    assert.match(result.exchange_rate_date, /^\d{4}-\d{2}-\d{2}$/);
  });
});

