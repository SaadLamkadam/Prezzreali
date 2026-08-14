/**
 * OfferSnapshotStore — Phase 6 persistence contract for hydration attempts.
 *
 * Single point of truth for writing snapshots into the `offer_snapshots`
 * collection. Enforces INV-SNAPSHOT-001 (failed attempts cannot erase
 * confirmed truth) at the store layer so callers cannot bypass it even by
 * passing crafted flags.
 *
 * Hard constraints (Phase 6 contract):
 *   - NO live Amazon HTTP request — this file imports zero scraper modules.
 *   - NO public route may invoke writeOfferSnapshotAttempt /
 *     writeConfirmedOfferSnapshot (audited by tests).
 *   - server.js MUST NOT import this module at top level (audited by tests).
 *
 * Two truths are stored separately for each (asin, marketplace):
 *   - latestAttempt    (any attempt — success, failure, blocked, etc.)
 *   - lastConfirmed    (only successful confirmed delivered totals)
 *
 * A failed attempt becomes the new latestAttempt but never replaces the
 * existing lastConfirmed.
 */

export const OFFER_SNAPSHOT_COLLECTION = 'offer_snapshots';

export const VALID_MARKETPLACES = Object.freeze([
  'amazon.de',
  'amazon.it',
  'amazon.fr',
  'amazon.es',
]);

export const VALID_AVAILABILITY = Object.freeze([
  'AVAILABLE',
  'OUT_OF_STOCK',
  'UNKNOWN',
]);

export const VALID_DELIVERY_STATUS = Object.freeze([
  'CONFIRMED',
  'ESTIMATED',
  'NOT_CONFIRMED',
  'UNAVAILABLE',
  'NOT_STATED',
  'FAILED',
]);

export const VALID_CONFIDENCE = Object.freeze([
  'CONFIRMED_TOTAL',
  'CONFIRMED_FREE_SHIPPING',
  'SHIPPING_PRICE_STATED',
  'DELIVERY_NOT_AVAILABLE_TO_MALTA',
  'DELIVERY_NOT_CONFIRMED',
  'SHIPPING_NOT_STATED',
  'PARSER_FAILED',
  'CAPTCHA_OR_BLOCKED',
  'STALE',
  'UNKNOWN',
]);

export const VALID_SOURCE_METHOD = Object.freeze([
  'PRODUCT_PAGE_TEXT',
  'OFFER_LISTING_PAGE',
  'CART_ESTIMATE',
  'HTML_SCRAPE',
  'MANUAL',
  'UNKNOWN',
]);

const CONFIRMABLE_CONFIDENCES = new Set([
  'CONFIRMED_TOTAL',
  'CONFIRMED_FREE_SHIPPING',
  'SHIPPING_PRICE_STATED',
]);

/**
 * Pure check: is this snapshot eligible to become lastConfirmed?
 *
 * Requires both:
 *   - confidence is in the confirmable set
 *   - the price/delivery payload backing that confidence is non-null
 *
 * CONFIRMED_TOTAL          → totalDeliveredPrice must be non-null
 * CONFIRMED_FREE_SHIPPING  → shippingPrice === 0 and itemPrice non-null
 * SHIPPING_PRICE_STATED    → shippingPrice non-null
 */
export function isConfirmable(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  if (!CONFIRMABLE_CONFIDENCES.has(snapshot.confidence)) return false;

  if (snapshot.confidence === 'CONFIRMED_TOTAL') {
    return typeof snapshot.totalDeliveredPrice === 'number';
  }
  if (snapshot.confidence === 'CONFIRMED_FREE_SHIPPING') {
    return snapshot.shippingPrice === 0 && typeof snapshot.itemPrice === 'number';
  }
  if (snapshot.confidence === 'SHIPPING_PRICE_STATED') {
    return typeof snapshot.shippingPrice === 'number';
  }
  return false;
}

function nowIso() {
  return new Date().toISOString();
}

function defaultExpiresAt() {
  // 24h freshness window — read model overrides when needed
  return new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
}

function validateBase(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') {
    throw new Error('snapshot must be an object');
  }
  if (typeof snapshot.asin !== 'string' || snapshot.asin.length === 0) {
    throw new Error('snapshot.asin required');
  }
  if (!VALID_MARKETPLACES.includes(snapshot.marketplace)) {
    throw new Error(`snapshot.marketplace invalid: ${snapshot.marketplace}`);
  }
  if (!VALID_AVAILABILITY.includes(snapshot.availability)) {
    throw new Error(`snapshot.availability invalid: ${snapshot.availability}`);
  }
  if (!VALID_DELIVERY_STATUS.includes(snapshot.deliveryStatus)) {
    throw new Error(`snapshot.deliveryStatus invalid: ${snapshot.deliveryStatus}`);
  }
  if (!VALID_CONFIDENCE.includes(snapshot.confidence)) {
    throw new Error(`snapshot.confidence invalid: ${snapshot.confidence}`);
  }
  if (!VALID_SOURCE_METHOD.includes(snapshot.sourceMethod)) {
    throw new Error(`snapshot.sourceMethod invalid: ${snapshot.sourceMethod}`);
  }
  if (typeof snapshot.scrapeAttemptId !== 'string' || snapshot.scrapeAttemptId.length === 0) {
    throw new Error('snapshot.scrapeAttemptId required');
  }
}

function normalize(snapshot) {
  validateBase(snapshot);
  const checkedAt = snapshot.checkedAt || nowIso();
  const expiresAt = snapshot.expiresAt || defaultExpiresAt();
  return {
    asin: snapshot.asin,
    marketplace: snapshot.marketplace,
    productTitle: snapshot.productTitle ?? null,
    imageUrl: snapshot.imageUrl ?? null,
    productUrl: snapshot.productUrl ?? null,
    itemPrice: typeof snapshot.itemPrice === 'number' ? snapshot.itemPrice : null,
    shippingPrice: typeof snapshot.shippingPrice === 'number' ? snapshot.shippingPrice : null,
    totalDeliveredPrice:
      typeof snapshot.totalDeliveredPrice === 'number' ? snapshot.totalDeliveredPrice : null,
    currency: snapshot.currency ?? null,
    availability: snapshot.availability,
    deliveryStatus: snapshot.deliveryStatus,
    confidence: snapshot.confidence,
    sourceMethod: snapshot.sourceMethod,
    checkedAt,
    expiresAt,
    evidenceText: snapshot.evidenceText ?? null,
    failureReason: snapshot.failureReason ?? null,
    scrapeAttemptId: snapshot.scrapeAttemptId,
    // Caller-provided isLatestAttempt / isLastConfirmed are IGNORED — set
    // exclusively by the store based on confidence + previous state.
    isLatestAttempt: true,
    isLastConfirmed: false,
  };
}

/**
 * Write a snapshot attempt. The store decides:
 *   - whether it becomes lastConfirmed (only if isConfirmable)
 *   - which previous rows to demote
 *
 * Returns the persisted row.
 */
export async function writeOfferSnapshotAttempt(db, snapshot) {
  const row = normalize(snapshot);
  const col = db.collection(OFFER_SNAPSHOT_COLLECTION);

  // Always demote previous latestAttempt for (asin, marketplace).
  await col.updateMany(
    { asin: row.asin, marketplace: row.marketplace, isLatestAttempt: true },
    { $set: { isLatestAttempt: false } },
  );

  if (isConfirmable(row)) {
    // Demote previous lastConfirmed only when we have a new confirmed truth.
    await col.updateMany(
      { asin: row.asin, marketplace: row.marketplace, isLastConfirmed: true },
      { $set: { isLastConfirmed: false } },
    );
    row.isLastConfirmed = true;
  }
  // For non-confirmable rows we leave existing lastConfirmed untouched.

  await col.insertOne(row);
  return row;
}

/**
 * Thin wrapper. Kept as a separate export so callers and tests can express
 * intent ("I'm writing a confirmed snapshot"). The store still validates;
 * passing a non-confirmable confidence here will NOT become lastConfirmed.
 */
export async function writeConfirmedOfferSnapshot(db, snapshot) {
  return writeOfferSnapshotAttempt(db, snapshot);
}

export async function getLatestAttempt(db, asin, marketplace) {
  const col = db.collection(OFFER_SNAPSHOT_COLLECTION);
  return col.findOne({ asin, marketplace, isLatestAttempt: true });
}

export async function getLastConfirmedSnapshot(db, asin, marketplace) {
  const col = db.collection(OFFER_SNAPSHOT_COLLECTION);
  return col.findOne({ asin, marketplace, isLastConfirmed: true });
}

export async function getMarketplaceSnapshotsForProduct(db, asin) {
  const col = db.collection(OFFER_SNAPSHOT_COLLECTION);
  const rows = await col
    .find({ asin, $or: [{ isLatestAttempt: true }, { isLastConfirmed: true }] })
    .toArray();
  // Group by marketplace
  const out = {};
  for (const mp of VALID_MARKETPLACES) {
    out[mp] = { latestAttempt: null, lastConfirmed: null };
  }
  for (const row of rows) {
    if (!out[row.marketplace]) continue;
    if (row.isLatestAttempt) out[row.marketplace].latestAttempt = row;
    if (row.isLastConfirmed) out[row.marketplace].lastConfirmed = row;
  }
  return out;
}

/**
 * Pure helper — given a previous confirmed snapshot and a new failed
 * attempt, return the failed attempt unchanged with isLastConfirmed false.
 * Exposed so callers / read-model code can express the preservation
 * decision without going through the DB. Mostly useful for tests.
 */
export function preserveLastConfirmedOnFailure(previousConfirmed, failedAttempt) {
  if (!failedAttempt) {
    throw new Error('failedAttempt required');
  }
  if (isConfirmable(failedAttempt)) {
    throw new Error('attempt is confirmable — preservation does not apply');
  }
  return {
    failedAttempt: { ...failedAttempt, isLatestAttempt: true, isLastConfirmed: false },
    preservedConfirmed: previousConfirmed
      ? { ...previousConfirmed, isLastConfirmed: true }
      : null,
  };
}

export async function ensureOfferSnapshotIndexes(db) {
  const col = db.collection(OFFER_SNAPSHOT_COLLECTION);
  await col.createIndex({ asin: 1, marketplace: 1, isLatestAttempt: 1 });
  await col.createIndex({ asin: 1, marketplace: 1, isLastConfirmed: 1 });
  await col.createIndex({ asin: 1, marketplace: 1, checkedAt: -1 });
}
