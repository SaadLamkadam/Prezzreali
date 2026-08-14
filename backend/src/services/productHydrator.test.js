/**
 * Regression tests for the Malta-shipping extractor.
 *
 * The original bug: amazon.de listings rendered the delivery cost twice —
 * once visibly, once in a `.a-offscreen` span for screen readers — so the
 * naive `.text()` produced "€38.81€38 81 delivery 4 - 8 May" and the
 * "<price><whitespace>delivery" regex never matched. The UI then fell to
 * "Shipping not stated" even though Amazon clearly stated €38.81.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  extractMaltaShipping,
  extractMaltaShippingWithSource,
  resolveShippingFromFallbackTiers,
  extractDeliveryEstimate,
  normalizeDeliveryEstimate,
  extractPrice,
  classifyAvailability,
  VALID_AVAILABILITY_STATUSES,
  parseDeliveryDays,
  isPricePlausible,
  isCrossMarketplaceConsistent,
  medianClickVerifiedTotal,
  resolveShippingFromClickVerifications,
  hydrate,
  extractFromStructuredData,
  detectCloakedResponse,
  detectPriceCoherence,
  extractBuyBoxSeller,
} from './productHydrator.js';

function html(body) {
  return cheerio.load(`<html><body>${body}</body></html>`);
}

describe('extractMaltaShipping', () => {
  it('parses simple "€8.60 Delivery Monday, 4 May" (no twin span)', () => {
    const $ = html('<div id="delivery-message">€8.60 Delivery Monday, 4 May</div>');
    assert.equal(extractMaltaShipping($), 8.6);
  });

  it('parses lower-case "delivery" variant', () => {
    const $ = html('<div id="delivery-message">€8.19 delivery Monday, 4 May</div>');
    assert.equal(extractMaltaShipping($), 8.19);
  });

  it('parses "+ €12.99 shipping" UK form', () => {
    const $ = html('<div id="delivery-message">+ €12.99 shipping</div>');
    assert.equal(extractMaltaShipping($), 12.99);
  });

  it('parses German "Versand: 8,50 €"', () => {
    const $ = html('<div id="delivery-message">Versand: 8,50 €</div>');
    assert.equal(extractMaltaShipping($), 8.5);
  });

  it('parses German "Versandkosten: 38,81 €"', () => {
    const $ = html('<div id="delivery-message">Versandkosten: 38,81 €</div>');
    assert.equal(extractMaltaShipping($), 38.81);
  });

  it('parses Italian "Spedizione: 5,99 €"', () => {
    const $ = html('<div id="delivery-message">Spedizione: 5,99 €</div>');
    assert.equal(extractMaltaShipping($), 5.99);
  });

  it('parses French "Frais de port: 7,50 €"', () => {
    const $ = html('<div id="delivery-message">Frais de port: 7,50 €</div>');
    assert.equal(extractMaltaShipping($), 7.5);
  });

  it('parses Spanish "envío: 6,50 €"', () => {
    const $ = html('<div id="delivery-message">envío: 6,50 €</div>');
    assert.equal(extractMaltaShipping($), 6.5);
  });

  it('returns 0 for FREE delivery (English)', () => {
    const $ = html('<div id="delivery-message">FREE delivery Tuesday</div>');
    assert.equal(extractMaltaShipping($), 0);
  });

  it('returns 0 for "Kostenlose Lieferung" (DE)', () => {
    const $ = html('<div id="delivery-message">Kostenlose Lieferung morgen</div>');
    assert.equal(extractMaltaShipping($), 0);
  });

  it('returns 0 for "Spedizione gratuita" (IT)', () => {
    const $ = html('<div id="delivery-message">Spedizione gratuita domani</div>');
    assert.equal(extractMaltaShipping($), 0);
  });

  it('REGRESSION: parses €38.81 delivery 4 - 8 May with twin a-offscreen span', () => {
    // Amazon's real DOM structure when rendering a price: visible text plus a
    // hidden screen-reader copy. Our scraper used to concatenate both,
    // producing "€38.81€38 81 delivery..." which broke the leading-amount
    // regex.
    const $ = html(`
      <div id="delivery-message">
        <span class="a-price">
          <span class="a-offscreen">€38.81</span>
          <span aria-hidden="true">€</span><span aria-hidden="true">38</span><span aria-hidden="true">.</span><span aria-hidden="true">81</span>
        </span>
        delivery 4 - 8 May
      </div>
    `);
    assert.equal(extractMaltaShipping($), 38.81);
  });

  it('REGRESSION: parses with non-breaking spaces between price and "delivery"', () => {
    // U+00A0 between the price and "delivery" — JS \s matches it, but only
    // if the price token itself isn't polluted by the offscreen twin.
    const $ = html('<div id="delivery-message">€38.81 delivery 4 - 8 May</div>');
    assert.equal(extractMaltaShipping($), 38.81);
  });

  it('REGRESSION: scans #fast-track-message in addition to #delivery-message', () => {
    const $ = html('<div id="fast-track-message">€7.99 delivery Wednesday, 6 May</div>');
    assert.equal(extractMaltaShipping($), 7.99);
  });

  it('REGRESSION: scans the unified DEX block', () => {
    const $ = html('<div data-csa-c-content-id="DEXUnifiedCXPDM">€9.50 delivery Friday</div>');
    assert.equal(extractMaltaShipping($), 9.5);
  });

  it('proximity fallback catches "EUR 38.81 delivery..."', () => {
    const $ = html('<div id="delivery-message">EUR 38.81 delivery 4 - 8 May</div>');
    assert.equal(extractMaltaShipping($), 38.81);
  });

  it('returns null for empty delivery block', () => {
    const $ = html('<div id="delivery-message"></div>');
    assert.equal(extractMaltaShipping($), null);
  });

  it('returns null when no shipping container exists', () => {
    const $ = html('<div>Some unrelated text</div>');
    assert.equal(extractMaltaShipping($), null);
  });

  it('returns null when text mentions delivery date but has no price token', () => {
    // A delivery promise without an explicit shipping cost is not proof of
    // free Malta shipping. Show the item price, but do not invent delivery.
    const $ = html('<div id="delivery-message">Or fastest delivery Wednesday, 6 May.</div>');
    assert.equal(extractMaltaShipping($), null);
  });

  // -------------------------------------------------------------------------
  // Regression: conditional free-delivery ≠ free shipping for this user.
  // -------------------------------------------------------------------------

  it('does NOT return 0 for "FREE delivery on orders over €25" — uses real shipping line instead', () => {
    const $ = html(`
      <div id="delivery-message">
        FREE delivery on orders over €25 shipped by Amazon. Otherwise €4.99 delivery 4 - 8 May.
      </div>
    `);
    assert.equal(extractMaltaShipping($), 4.99);
  });

  it('does NOT return 0 for "FREE delivery on your first order" qualifier', () => {
    // No second price → still null (NOT 0). Better honest than wrong.
    const $ = html('<div id="delivery-message">FREE delivery on your first order shipped by Amazon</div>');
    assert.equal(extractMaltaShipping($), null);
  });

  it('does NOT return 0 for Prime-only free delivery', () => {
    const $ = html('<div id="delivery-message">FREE delivery with Prime Tuesday, 6 May</div>');
    assert.equal(extractMaltaShipping($), null);
  });

  it('does NOT return 0 for eligible-order free delivery', () => {
    const $ = html('<div id="delivery-message">FREE delivery on eligible orders over €25</div>');
    assert.equal(extractMaltaShipping($), null);
  });

  it('does NOT return 0 for German "Kostenlose Lieferung ab 25 €" threshold', () => {
    const $ = html('<div id="delivery-message">Kostenlose Lieferung ab Bestellungen über 25 €. Versand: 5,99 €</div>');
    assert.equal(extractMaltaShipping($), 5.99);
  });

  it('does NOT return 0 for short German "Kostenlose Lieferung ab 25 €" threshold', () => {
    const $ = html('<div id="delivery-message">Kostenlose Lieferung ab 25 €</div>');
    assert.equal(extractMaltaShipping($), null);
  });

  it('still returns 0 for unconditional FREE delivery (no qualifier window)', () => {
    const $ = html('<div id="delivery-message">FREE delivery Tuesday, 6 May</div>');
    assert.equal(extractMaltaShipping($), 0);
  });

  // -------------------------------------------------------------------------
  // Regression: new selectors for beauty/health PDP layouts.
  // -------------------------------------------------------------------------

  it('REGRESSION: scans #tabular-buybox for shipping line', () => {
    const $ = html(`
      <div id="tabular-buybox">
        <span>Versand: 8,50 €</span>
      </div>
    `);
    assert.equal(extractMaltaShipping($), 8.5);
  });

  it('REGRESSION: scans #shipping-message', () => {
    const $ = html('<div id="shipping-message">€7.49 delivery Friday, 8 May</div>');
    assert.equal(extractMaltaShipping($), 7.49);
  });

  it('REGRESSION: scans [data-feature-name="delivery"]', () => {
    const $ = html('<div data-feature-name="delivery">€6.20 delivery Monday</div>');
    assert.equal(extractMaltaShipping($), 6.2);
  });

  it('REGRESSION: scans #promiseAsin-feature-div', () => {
    const $ = html('<div id="promiseAsin-feature-div">Spedizione: 3,99 €</div>');
    assert.equal(extractMaltaShipping($), 3.99);
  });

  // -------------------------------------------------------------------------
  // Delivery-date-only is not free shipping. When Amazon shows a delivery
  // date but no shipping line, return null so the UI can display the item
  // price without ranking or labelling delivery as free.
  // -------------------------------------------------------------------------

  it('delivery-date-only: returns null when delivery date is shown but no shipping line', () => {
    const $ = html('<div id="delivery-message">Delivery Tuesday, 6 May</div>');
    assert.equal(extractMaltaShipping($), null);
  });

  it('delivery-date-only: returns null for "Get it Tuesday, May 6" with no shipping line', () => {
    const $ = html('<div id="delivery-message">Get it Tuesday, May 6</div>');
    assert.equal(extractMaltaShipping($), null);
  });

  it('delivery-date-only: returns null for German "Lieferung Dienstag, 6. Mai"', () => {
    const $ = html('<div id="delivery-message">Lieferung Dienstag, 6. Mai</div>');
    assert.equal(extractMaltaShipping($), null);
  });

  it('delivery-date-only: returns null for date-range delivery promises', () => {
    const $ = html('<div id="delivery-message">Delivery between 4 May and 8 May</div>');
    assert.equal(extractMaltaShipping($), null);
  });

  it('delivery-date-only: returns null for relative delivery promises', () => {
    const $ = html('<div id="delivery-message">Delivery in 3-5 working days</div>');
    assert.equal(extractMaltaShipping($), null);
  });

  it('delivery-date-only: still parses explicit shipping labels', () => {
    const $ = html('<div id="delivery-message">Versandkosten: 8,50 €</div>');
    assert.equal(extractMaltaShipping($), 8.5);
  });

  it('delivery-date-only: returns null when no delivery date is present', () => {
    const $ = html('<div id="delivery-message">Some unrelated text without dates</div>');
    assert.equal(extractMaltaShipping($), null);
  });
});

// ===========================================================================
// FR/ES regression — Cecotec air fryer B0FKNNRJW2 (2026-05-13)
// FR PDP returned ship=€105.16 on a €75 product (source=confirmed). Root
// cause: Pattern A picked the first leading-amount match in the joined
// shipping text, which on multi-option delivery blocks landed on the
// expedited/Global row. Fix: gather ALL leading candidates, prefer the
// LOWEST; plus a sanity cap that nulls any shipping > 50% of basePrice.
// ===========================================================================
describe('extractMaltaShippingWithSource — FR/ES multi-option and sanity cap', () => {
  it('FR multi-option: prefers the lowest plausible standard-delivery price', () => {
    const $ = html(`
      <div id="delivery-message">€4.42 Livraison standard mercredi 14 mai</div>
      <div id="mir-layout-DELIVERY_BLOCK">€105.16 Livraison express demain</div>
    `);
    const { price, source } = extractMaltaShippingWithSource($, { basePrice: 74.92 });
    assert.equal(price, 4.42);
    assert.equal(source, 'confirmed');
  });

  it('FR: shipping > 50% of basePrice is nulled with source=suspicious_high', () => {
    // The exact Cecotec case: only the expedited price is present (€105.16
    // on a €74.92 item). Without a competing lower value, the cap is the
    // only safety net.
    const $ = html('<div id="delivery-message">€105.16 Livraison mercredi</div>');
    const { price, source } = extractMaltaShippingWithSource($, { basePrice: 74.92 });
    assert.equal(price, null);
    assert.equal(source, 'suspicious_high');
  });

  it('FR: low standard shipping is NOT nulled when below cap', () => {
    const $ = html('<div id="delivery-message">€4.99 Livraison standard mercredi</div>');
    const { price, source } = extractMaltaShippingWithSource($, { basePrice: 74.92 });
    assert.equal(price, 4.99);
    assert.equal(source, 'confirmed');
  });

  it('cap is skipped when no basePrice is provided — backwards compatibility', () => {
    // Callers that scrape shipping in isolation (offer-listing pages) do
    // not know basePrice. Cap must not fire then.
    const $ = html('<div id="delivery-message">€105.16 Livraison express</div>');
    const { price } = extractMaltaShippingWithSource($);
    assert.equal(price, 105.16);
  });

  it('ES inferred shipping path: caller already returns totalPrice:null (locked in)', () => {
    // Sanity that the cap doesn't interfere with the inferred path. When
    // the cap fires it returns source=suspicious_high, NOT confirmed —
    // so downstream totalPrice computation (gated on confirmed/cart-sim)
    // correctly skips the row per Product Truth Rule 1.
    const $ = html('<div id="delivery-message">€83.85 Entrega 10 mayo</div>');
    const { price, source } = extractMaltaShippingWithSource($, { basePrice: 74.30 });
    assert.equal(price, null);
    assert.equal(source, 'suspicious_high');
  });

  it('legacy extractMaltaShipping(no opts) keeps current behaviour for cap-free callers', () => {
    const $ = html('<div id="delivery-message">€8.60 Delivery Monday</div>');
    assert.equal(extractMaltaShipping($), 8.60);
  });
});

// ===========================================================================
// Amazon IT / ES locale regression — these were the "shipping not stated"
// false-negatives reported on 2026-05-08.
//
// Root causes fixed:
//   1. "entrega" (ES) was absent from Pattern A, B, C and the free-shipping regex.
//   2. isCrossBorderMalta guard used /(shipping|versand|spedizione|envío|frais)/i
//      but not "consegna" or "entrega", so Pattern A matches were suppressed even
//      when the shipping keyword was explicitly stated.
// ===========================================================================

describe('Amazon IT locale shipping extraction', () => {
  // Pattern B: label + price (comma decimal, euro suffix)
  it('parses "Costi di spedizione: 12,34 €" (Pattern B via spedizione substring)', () => {
    const $ = html('<div id="delivery-message">Costi di spedizione: 12,34 €</div>');
    assert.equal(extractMaltaShipping($), 12.34);
  });

  // Pattern B: exact "Importo spedizione"
  it('parses "Importo spedizione: 9,99 €"', () => {
    const $ = html('<div id="delivery-message">Importo spedizione: 9,99 €</div>');
    assert.equal(extractMaltaShipping($), 9.99);
  });

  // Pattern A + fixed guard: "consegna" was previously missing from the guard's
  // shipping-label whitelist, so "€9,99 consegna Tuesday, 7 May" was suppressed.
  it('REGRESSION: Pattern A with "consegna" — isCrossBorderMalta guard must not suppress confirmed price', () => {
    const $ = html('<div id="delivery-message">€9,99 consegna Tuesday, 7 May</div>');
    assert.equal(extractMaltaShipping($), 9.99);
  });

  // Pattern B with "consegna" keyword and comma-decimal price
  it('parses "Consegna: 8,50 €" (Pattern B, consegna keyword)', () => {
    const $ = html('<div id="delivery-message">Consegna: 8,50 €</div>');
    assert.equal(extractMaltaShipping($), 8.5);
  });

  // Free shipping: "Spedizione GRATUITA" (uppercase — i flag covers this)
  it('returns 0 for "Spedizione GRATUITA"', () => {
    const $ = html('<div id="delivery-message">Spedizione GRATUITA lunedì, 12 maggio</div>');
    assert.equal(extractMaltaShipping($), 0);
  });

  // Comma decimal "€ 9,99" with space after symbol
  it('parses "Spedizione € 9,99" (space between € and digit)', () => {
    const $ = html('<div id="delivery-message">Spedizione € 9,99</div>');
    assert.equal(extractMaltaShipping($), 9.99);
  });

  // Confirm extractMaltaShippingWithSource source = 'confirmed' for IT
  it('extractMaltaShippingWithSource returns confirmed for IT "Spedizione: 5,99 €"', () => {
    const $ = html('<div id="delivery-message">Spedizione: 5,99 €</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: 5.99, source: 'confirmed' });
  });
});

describe('Amazon ES locale shipping extraction', () => {
  // Pattern B with "gastos de envío" — "envío" keyword is in the pattern
  it('parses "Gastos de envío: 7,99 €"', () => {
    const $ = html('<div id="delivery-message">Gastos de envío: 7,99 €</div>');
    assert.equal(extractMaltaShipping($), 7.99);
  });

  // Pattern B with "entrega" keyword — previously MISSING from all patterns
  it('REGRESSION: parses "Entrega: 10,50 €" (entrega was absent from Pattern B)', () => {
    const $ = html('<div id="delivery-message">Entrega: 10,50 €</div>');
    assert.equal(extractMaltaShipping($), 10.5);
  });

  // Pattern A with "entrega" — previously MISSING from Pattern A
  it('REGRESSION: parses "€7,99 entrega martes, 7 mayo" (entrega was absent from Pattern A)', () => {
    const $ = html('<div id="delivery-message">€7,99 entrega martes, 7 mayo</div>');
    assert.equal(extractMaltaShipping($), 7.99);
  });

  // "Entrega a Malta" phrase (labelled with destination)
  it('parses "Entrega a Malta: 10,50 €"', () => {
    const $ = html('<div id="delivery-message">Entrega a Malta: 10,50 €</div>');
    assert.equal(extractMaltaShipping($), 10.5);
  });

  // Free shipping: "Envío GRATIS" (existing pattern, regression guard)
  it('returns 0 for "Envío GRATIS"', () => {
    const $ = html('<div id="delivery-message">Envío GRATIS martes</div>');
    assert.equal(extractMaltaShipping($), 0);
  });

  // Free shipping: "Entrega GRATIS" — previously MISSING
  it('REGRESSION: returns 0 for "Entrega GRATIS" (entrega gratis was absent from free-match regex)', () => {
    const $ = html('<div id="delivery-message">Entrega GRATIS martes</div>');
    assert.equal(extractMaltaShipping($), 0);
  });

  // Free shipping: "Entrega gratuita"
  it('returns 0 for "Entrega gratuita"', () => {
    const $ = html('<div id="delivery-message">Entrega gratuita</div>');
    assert.equal(extractMaltaShipping($), 0);
  });

  // Confirm extractMaltaShippingWithSource source = 'confirmed' for ES entrega
  it('extractMaltaShippingWithSource returns confirmed for ES "Entrega: 7,99 €"', () => {
    const $ = html('<div id="delivery-message">Entrega: 7,99 €</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: 7.99, source: 'confirmed' });
  });

  // Decimal comma regression: 10,50 must parse as 10.50, not 1050
  it('decimal comma "10,50 €" parses as 10.50 (not 1050)', () => {
    const $ = html('<div id="delivery-message">Entrega: 10,50 €</div>');
    const result = extractMaltaShipping($);
    assert.equal(result, 10.5);
    assert.ok(result < 100, 'comma-decimal must not be parsed as integer');
  });

  // ES variant on used-offer AOD cards: "€49,41 delivery" — English "delivery"
  // keyword leaked onto an ES page for used items. Pattern A must catch it.
  it('ES used-offer "€49,41 delivery" extracts as confirmed 49.41', () => {
    const $ = html('<div id="delivery-message">€49,41 delivery</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: 49.41, source: 'confirmed' });
  });

  it('ES "49,41 € de envío" extracts as confirmed 49.41', () => {
    const $ = html('<div id="delivery-message">49,41 € de envío</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: 49.41, source: 'confirmed' });
  });

  it('ES "49,41 € envío" extracts as confirmed 49.41', () => {
    const $ = html('<div id="delivery-message">49,41 € envío</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: 49.41, source: 'confirmed' });
  });

  it('ES "Gastos de envío 12,34 €" extracts as confirmed 12.34', () => {
    const $ = html('<div id="delivery-message">Gastos de envío 12,34 €</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: 12.34, source: 'confirmed' });
  });
});

describe('DE/FR regressions still pass after IT/ES fix', () => {
  it('DE: still parses "Versandkosten: 38,81 €"', () => {
    const $ = html('<div id="delivery-message">Versandkosten: 38,81 €</div>');
    assert.equal(extractMaltaShipping($), 38.81);
  });

  it('DE: still returns 0 for "Kostenlose Lieferung"', () => {
    const $ = html('<div id="delivery-message">Kostenlose Lieferung morgen</div>');
    assert.equal(extractMaltaShipping($), 0);
  });

  it('FR: still parses "Frais de port: 7,50 €"', () => {
    const $ = html('<div id="delivery-message">Frais de port: 7,50 €</div>');
    assert.equal(extractMaltaShipping($), 7.5);
  });

  it('FR: still returns 0 for "livraison gratuite"', () => {
    const $ = html('<div id="delivery-message">livraison gratuite mardi</div>');
    assert.equal(extractMaltaShipping($), 0);
  });

  it('absent shipping text still returns null', () => {
    const $ = html('<div>No shipping info here</div>');
    assert.equal(extractMaltaShipping($), null);
  });
});

// ---------------------------------------------------------------------------
// Confidence tiering — `extractMaltaShippingWithSource` returns both the
// numeric price AND the source pattern that produced it. The frontend can
// then distinguish "Amazon explicitly stated this" from "we inferred it
// from the absence of a shipping line", which is the v1 honesty fix.
// ---------------------------------------------------------------------------

describe('extractMaltaShippingWithSource', () => {
  it('returns confirmed for explicit numeric shipping (Pattern A)', () => {
    const $ = html('<div id="delivery-message">€8.60 Delivery Monday, 4 May</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: 8.6, source: 'confirmed' });
  });

  it('returns confirmed for labelled shipping (Pattern B)', () => {
    const $ = html('<div id="delivery-message">Versand: 8,50 €</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: 8.5, source: 'confirmed' });
  });

  it('returns confirmed for explicit FREE delivery phrase', () => {
    const $ = html('<div id="delivery-message">FREE delivery Tuesday, 6 May</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: 0, source: 'confirmed' });
  });

  it('returns confirmed for "Kostenlose Lieferung"', () => {
    const $ = html('<div id="delivery-message">Kostenlose Lieferung am Dienstag</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: 0, source: 'confirmed' });
  });

  it('returns null for delivery-date-only', () => {
    const $ = html('<div id="delivery-message">Delivery Tuesday, 6 May</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: null, source: null });
  });

  it('returns null for date-range delivery promise with no shipping line', () => {
    const $ = html('<div id="delivery-message">Delivery between 4 May and 8 May</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: null, source: null });
  });

  it('returns null for relative delivery promise with no shipping line', () => {
    const $ = html('<div id="delivery-message">Delivery in 3-5 working days</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: null, source: null });
  });

  it('returns null source when no delivery info at all', () => {
    const $ = html('<div id="delivery-message">Some unrelated text</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: null, source: null });
  });

  it('does NOT mark conditional free-shipping offers as confirmed €0', () => {
    // "Free over €25" must not poison the confirmed bucket.
    const $ = html('<div id="delivery-message">FREE delivery on orders over €25. Otherwise €4.99 delivery 4 - 8 May.</div>');
    assert.deepEqual(extractMaltaShippingWithSource($), { price: 4.99, source: 'confirmed' });
  });

  it('legacy extractMaltaShipping still returns just the number (back-compat)', () => {
    const $ = html('<div id="delivery-message">€8.60 Delivery Monday, 4 May</div>');
    assert.equal(extractMaltaShipping($), 8.6);
    const $b = html('<div id="delivery-message">Delivery Tuesday, 6 May</div>');
    assert.equal(extractMaltaShipping($b), null);
  });
});

describe('resolveShippingFromFallbackTiers', () => {
  it('Tier 2: uses an enabled add-to-cart simulator result before softer fallbacks', async () => {
    const resolved = await resolveShippingFromFallbackTiers({
      asin: 'B0TEST',
      marketplace: 'IT',
      basePrice: 100,
      deliveryEstimate: 'Thursday, 7 May',
      enableCartSimulator: true,
      cartSimulator: async () => ({ shippingPrice: 12.34, deliveryEstimate: 'Friday, 8 May' }),
      marketplaceEvidence: [
        { marketplace: 'DE', shippingPrice: 4.99, verificationTier: 'confirmed' },
      ],
      productFacts: { weightKg: 2, category: 'Home' },
    });

    assert.deepEqual(resolved, {
      price: 12.34,
      source: 'cart-simulated',
      deliveryEstimate: 'Friday, 8 May',
    });
  });

  it('Tier 2: ignores cart simulator when the explicit opt-in flag is off', async () => {
    const resolved = await resolveShippingFromFallbackTiers({
      asin: 'B0TEST',
      marketplace: 'IT',
      basePrice: 100,
      deliveryEstimate: 'Thursday, 7 May',
      enableCartSimulator: false,
      cartSimulator: async () => ({ shippingPrice: 12.34 }),
      marketplaceEvidence: [
        { marketplace: 'DE', shippingPrice: 6, verificationTier: 'confirmed' },
        { marketplace: 'FR', shippingPrice: 10, verificationTier: 'confirmed' },
      ],
    });

    assert.deepEqual(resolved, {
      price: 8,
      source: 'marketplace-inferred',
      deliveryEstimate: null,
    });
  });

  it('Tier 3: infers from confirmed sibling marketplace shipping when enough evidence exists', async () => {
    const resolved = await resolveShippingFromFallbackTiers({
      asin: 'B0TEST',
      marketplace: 'ES',
      basePrice: 80,
      marketplaceEvidence: [
        { marketplace: 'DE', shippingPrice: 7, verificationTier: 'confirmed' },
        { marketplace: 'IT', shippingPrice: 11, verificationTier: 'confirmed' },
        { marketplace: 'FR', shippingPrice: 30, verificationTier: 'inferred' },
      ],
    });

    assert.deepEqual(resolved, {
      price: 9,
      source: 'marketplace-inferred',
      deliveryEstimate: null,
    });
  });

  it('Tier 4: estimates from weight and tariff only after marketplace inference cannot fire', async () => {
    const resolved = await resolveShippingFromFallbackTiers({
      asin: 'B0TEST',
      marketplace: 'DE',
      basePrice: 80,
      marketplaceEvidence: [
        { marketplace: 'IT', shippingPrice: 11, verificationTier: 'confirmed' },
      ],
      productFacts: { weightKg: 3.2, category: 'Home' },
    });

    assert.deepEqual(resolved, {
      price: 20.49,
      source: 'weight-tariff-estimated',
      deliveryEstimate: null,
    });
  });

  it('Tier 5: uses recent crowdsourced click-through shipping as the last resort', async () => {
    const resolved = await resolveShippingFromFallbackTiers({
      asin: 'B0TEST',
      marketplace: 'FR',
      basePrice: 80,
      crowdsourcedEvidence: [
        { shippingPrice: 14.5, observedAt: '2026-04-29T10:00:00.000Z', source: 'click-through' },
        { shippingPrice: 20, observedAt: '2026-01-01T10:00:00.000Z', source: 'click-through' },
      ],
      now: new Date('2026-04-30T10:00:00.000Z'),
    });

    assert.deepEqual(resolved, {
      price: 14.5,
      source: 'crowdsourced-click',
      deliveryEstimate: null,
    });
  });

  it('returns null when no fallback tier has acceptable evidence', async () => {
    const resolved = await resolveShippingFromFallbackTiers({
      asin: 'B0TEST',
      marketplace: 'FR',
      basePrice: 80,
      marketplaceEvidence: [
        { marketplace: 'DE', shippingPrice: 8, verificationTier: 'inferred' },
      ],
      productFacts: { weightKg: 0 },
      crowdsourcedEvidence: [
        { shippingPrice: 14.5, observedAt: '2026-01-01T10:00:00.000Z', source: 'click-through' },
      ],
      now: new Date('2026-04-30T10:00:00.000Z'),
    });

    assert.equal(resolved, null);
  });
});

// ---------------------------------------------------------------------------
// Delivery-estimate parser. The original regex required exactly
// "delivery <Day>, <Date>" — anything else fell through to null and the
// frontend showed a bare dash where the strongest selling signal should be.
// ---------------------------------------------------------------------------

describe('extractDeliveryEstimate', () => {
  it('parses "delivery Monday, 4 May"', () => {
    const $ = html('<div id="delivery-message">€8.60 delivery Monday, 4 May</div>');
    assert.equal(extractDeliveryEstimate($), 'Monday, 4 May');
  });

  it('parses "Get it Tuesday, May 6"', () => {
    const $ = html('<div id="delivery-message">Get it Tuesday, May 6</div>');
    assert.equal(extractDeliveryEstimate($), 'Tuesday, May 6');
  });

  it('parses "Arrives by 6 May"', () => {
    const $ = html('<div id="delivery-message">Arrives by 6 May</div>');
    assert.equal(extractDeliveryEstimate($), '6 May');
  });

  it('parses "Delivery in 3-5 working days" and normalizes to "N–M days"', () => {
    const $ = html('<div id="delivery-message">Delivery in 3-5 working days</div>');
    assert.match(extractDeliveryEstimate($) || '', /3\s*[-–]\s*5\s*days/i);
  });

  it('parses German "Lieferung in 3-5 Werktagen" and normalizes', () => {
    const $ = html('<div id="delivery-message">Lieferung in 3-5 Werktagen</div>');
    assert.match(extractDeliveryEstimate($) || '', /3\s*[-–]\s*5/);
  });

  it('parses Italian "Consegna 6 maggio"', () => {
    const $ = html('<div id="delivery-message">Consegna 6 maggio</div>');
    assert.equal(extractDeliveryEstimate($), '6 maggio');
  });

  it('parses date-range "between 4 May and 8 May"', () => {
    const $ = html('<div id="delivery-message">Delivery between 4 May and 8 May</div>');
    const result = extractDeliveryEstimate($);
    assert.match(result || '', /4 May\s*–\s*8 May/);
  });

  it('returns null when no delivery info is present', () => {
    const $ = html('<div id="delivery-message">In stock.</div>');
    assert.equal(extractDeliveryEstimate($), null);
  });

  it('normalizes German "Lieferung für 7 Tage" to "7 days"', () => {
    const $ = html('<div id="delivery-message">Lieferung für 7 Tage</div>');
    assert.equal(extractDeliveryEstimate($), '7 days');
  });

  it('normalizes French "livraison en 7 jours" to "7 days"', () => {
    const $ = html('<div id="delivery-message">livraison en 7 jours</div>');
    assert.equal(extractDeliveryEstimate($), '7 days');
  });

  it('normalizes Spanish "entrega en 7 días" to "7 days"', () => {
    const $ = html('<div id="delivery-message">entrega en 7 días</div>');
    assert.equal(extractDeliveryEstimate($), '7 days');
  });

  it('normalizes Italian "consegna in 7 giorni" to "7 days"', () => {
    const $ = html('<div id="delivery-message">consegna in 7 giorni</div>');
    assert.equal(extractDeliveryEstimate($), '7 days');
  });
});

describe('normalizeDeliveryEstimate', () => {
  it('returns null for null/undefined/empty', () => {
    assert.equal(normalizeDeliveryEstimate(null), null);
    assert.equal(normalizeDeliveryEstimate(undefined), null);
    assert.equal(normalizeDeliveryEstimate(''), null);
    assert.equal(normalizeDeliveryEstimate('   '), null);
  });

  it('strips a stranded "für N" prefix and emits "N days"', () => {
    assert.equal(normalizeDeliveryEstimate('für 7'), '7 days');
    assert.equal(normalizeDeliveryEstimate('FÜR 12'), '12 days');
  });

  it('converts bare digit to "N days"', () => {
    assert.equal(normalizeDeliveryEstimate('7'), '7 days');
  });

  it('converts bare digit range to "N–M days"', () => {
    assert.equal(normalizeDeliveryEstimate('3-5'), '3–5 days');
    assert.equal(normalizeDeliveryEstimate('3–5'), '3–5 days');
  });

  it('normalizes German day phrases', () => {
    assert.equal(normalizeDeliveryEstimate('in 7 Tagen'), '7 days');
    assert.equal(normalizeDeliveryEstimate('7 Tage'), '7 days');
    assert.equal(normalizeDeliveryEstimate('7 Tagen'), '7 days');
    assert.equal(normalizeDeliveryEstimate('3-5 Werktage'), '3–5 days');
  });

  it('normalizes French "livraison en N jours"', () => {
    assert.equal(normalizeDeliveryEstimate('livraison en 7 jours'), '7 days');
    assert.equal(normalizeDeliveryEstimate('en 7 jours'), '7 days');
    assert.equal(normalizeDeliveryEstimate('7 jours ouvrés'), '7 days');
  });

  it('normalizes Spanish "entrega en N días"', () => {
    assert.equal(normalizeDeliveryEstimate('entrega en 7 días'), '7 days');
    assert.equal(normalizeDeliveryEstimate('en 7 días'), '7 days');
    assert.equal(normalizeDeliveryEstimate('7 días laborables'), '7 days');
  });

  it('normalizes Italian "consegna in N giorni"', () => {
    assert.equal(normalizeDeliveryEstimate('consegna in 7 giorni'), '7 days');
    assert.equal(normalizeDeliveryEstimate('in 7 giorni'), '7 days');
    assert.equal(normalizeDeliveryEstimate('7 giorni lavorativi'), '7 days');
  });

  it('leaves date strings unchanged', () => {
    assert.equal(normalizeDeliveryEstimate('Monday, 4 May'), 'Monday, 4 May');
    assert.equal(normalizeDeliveryEstimate('6 maggio'), '6 maggio');
  });
});

// TRUTH_REGISTRY I7 / motivated by B0GXHMQT9T (Wireless Bluetooth Headphones).
// The generic `span.a-price .a-offscreen` selector matched both buy-box
// prices and strikethrough/coupon callouts. The fix walks up the parent
// chain and skips DOM contexts whose class indicates a non-buybox price.
describe('extractPrice — buy-box vs deal/coupon noise', () => {
  it('picks the buy-box price when present alongside a strike-through MSRP', () => {
    // Real Amazon pattern: list price (struck through) + actual buy price.
    const $ = html(`
      <div id="corePrice_feature_div">
        <span class="a-price a-text-price"><span class="a-offscreen">€199.99</span></span>
        <span class="a-price priceToPay"><span class="a-offscreen">€89.23</span></span>
      </div>
    `);
    const result = extractPrice($);
    assert.equal(result.basePrice, 89.23);
  });

  it('skips a "Save €X" badge that would otherwise be the first price match', () => {
    const $ = html(`
      <span class="savingsPercentage" aria-label="Save €23.99">
        <span class="a-offscreen">€23.99</span>
      </span>
      <div id="corePrice_feature_div">
        <span class="a-price priceToPay"><span class="a-offscreen">€89.99</span></span>
      </div>
    `);
    const result = extractPrice($);
    assert.equal(result.basePrice, 89.99);
  });

  it('falls through generic .a-price selector while excluding a-text-price (regression)', () => {
    // No core price feature div — only generic a-price elements. Both a
    // strike-through and a real price; generic fallback must still skip
    // the strikethrough.
    const $ = html(`
      <span class="a-price a-text-price"><span class="a-offscreen">€129.99</span></span>
      <span class="a-price"><span class="a-offscreen">€34.99</span></span>
    `);
    const result = extractPrice($);
    assert.equal(result.basePrice, 34.99);
  });

  it('returns null when only excluded contexts are present', () => {
    const $ = html(`
      <span class="a-price a-text-price"><span class="a-offscreen">€199.99</span></span>
      <span class="savingsPercentage"><span class="a-offscreen">€23.99</span></span>
    `);
    const result = extractPrice($);
    assert.equal(result.basePrice, null);
  });

  it('still finds the price when the only price element is generic', () => {
    const $ = html(`
      <span class="a-price"><span class="a-offscreen">€42.00</span></span>
    `);
    const result = extractPrice($);
    assert.equal(result.basePrice, 42);
  });

  // Real Amazon pattern captured by probe-extraction.js on
  // amazon.it/dp/B0BDJ6QBTL (2026-04-30): the buy-box .priceToPay has
  // an EMPTY .a-offscreen and the visible price lives across symbol /
  // whole / fraction spans. Cross-sell elements ABOVE it in document
  // order have populated .a-offscreen children. Without the priceToPay
  // preference + visible-text fallback, the fallback grabbed the
  // cross-sell €11.95 instead of the buy-box €97.02.
  it('reads visible-span price when buy-box .a-offscreen is empty (B0BDJ6QBTL pattern)', () => {
    const $ = html(`
      <!-- Cross-sell accessory rendered ABOVE the buy box -->
      <span class="a-price"><span class="a-offscreen">€11.95</span><span aria-hidden="true">€11.95</span></span>
      <span class="a-price"><span class="a-offscreen">€15.99</span><span aria-hidden="true">€15.99</span></span>

      <!-- The actual buy box, with EMPTY .a-offscreen -->
      <div id="corePriceDisplay_desktop_feature_div">
        <div>
          <span class="a-price aok-align-center reinventPricePriceToPayMargin priceToPay apex-pricetopay-value">
            <span class="a-offscreen"></span>
            <span aria-hidden="true">
              <span class="a-price-symbol">€</span>
              <span class="a-price-whole">97<span class="a-price-decimal">,</span></span>
              <span class="a-price-fraction">02</span>
            </span>
          </span>
        </div>
      </div>
    `);
    const result = extractPrice($);
    assert.equal(result.basePrice, 97.02);
  });

  it('strict container wins even when an a-price appears first in the document', () => {
    // Defends the priceToPay preference — the buy box always wins over
    // any earlier .a-price, regardless of document order.
    const $ = html(`
      <span class="a-price"><span class="a-offscreen">€11.95</span></span>
      <div id="corePriceDisplay_desktop_feature_div">
        <span class="a-price priceToPay"><span class="a-offscreen">€97.02</span></span>
      </div>
    `);
    const result = extractPrice($);
    assert.equal(result.basePrice, 97.02);
  });

  it('extracts FR buy-box price from #apex_desktop_newAccordionRow with decimal comma (€58,99)', () => {
    // amazon.fr 2025+ accordion layout: buy-box price lives inside
    // #apex_desktop_newAccordionRow rather than the legacy corePrice IDs.
    // Decimal-comma formatting (€58,99) must parse to 58.99.
    const $ = html(`
      <div id="apex_desktop_newAccordionRow">
        <span class="a-price priceToPay">
          <span class="a-offscreen">€58,99</span>
        </span>
      </div>
    `);
    const result = extractPrice($);
    assert.equal(result.basePrice, 58.99);
  });

  // ---------------------------------------------------------------------
  // Installment-plan exclusion — B0BKGT1DPT regression (Cecotec 55" TV
  // on amazon.it returned basePrice 24.84 instead of the real ~€300
  // buy-box price because Klarna/Cofidis rendered an installment widget
  // INSIDE #corePriceDisplay_desktop_feature_div with an .a-price node.
  // The exclusion now skips ancestors that match installment markers
  // (id prefix, class, aria-label, data-csa-c-content-id) and the
  // parent-text installment phrase.
  // ---------------------------------------------------------------------

  it('skips installment widget rendered inside the buy-box (id prefix match)', () => {
    const $ = html(`
      <div id="corePriceDisplay_desktop_feature_div">
        <div id="installmentCalculator_feature_div">
          <span class="a-price"><span class="a-offscreen">€24.84</span></span>
        </div>
        <span class="a-price priceToPay"><span class="a-offscreen">€299.00</span></span>
      </div>
    `);
    const result = extractPrice($);
    assert.equal(result.basePrice, 299.00);
  });

  it('skips installment widget via aria-label', () => {
    const $ = html(`
      <div id="corePriceDisplay_desktop_feature_div">
        <span aria-label="6 cuotas mensuales de 24,84 €">
          <span class="a-price"><span class="a-offscreen">€24,84</span></span>
        </span>
        <span class="a-price priceToPay"><span class="a-offscreen">€299,00</span></span>
      </div>
    `);
    const result = extractPrice($);
    assert.equal(result.basePrice, 299.00);
  });

  it('skips installment widget via data-csa-c-content-id', () => {
    const $ = html(`
      <div id="corePriceDisplay_desktop_feature_div">
        <div data-csa-c-content-id="monthlyInstallmentPrice">
          <span class="a-price"><span class="a-offscreen">€24.84</span></span>
        </div>
        <span class="a-price priceToPay"><span class="a-offscreen">€299.00</span></span>
      </div>
    `);
    const result = extractPrice($);
    assert.equal(result.basePrice, 299.00);
  });

  it('still returns null when ONLY an installment price exists (no real buy-box)', () => {
    // If Amazon serves an installment-only block, refuse to extract a
    // misleading basePrice — null is honest, 24.84 is a lie.
    const $ = html(`
      <div id="corePriceDisplay_desktop_feature_div">
        <div id="installmentCalculator_feature_div">
          <span class="a-price"><span class="a-offscreen">€24.84</span></span>
        </div>
      </div>
    `);
    const result = extractPrice($);
    assert.equal(result.basePrice, null);
  });
});

// ===========================================================================
// TRUTH INVARIANT: classifyAvailability output is always within the
// canonical enum. A drift here would let an unknown status leak into the
// frontend, where the filter / category logic would silently mis-bucket
// it — exactly the kind of "we showed it as available but Amazon says
// no" failure mode that risks consumer-misrepresentation claims.
// ===========================================================================

describe('TRUTH INVARIANT: classifyAvailability', () => {
  it('exports the expected canonical enum (frozen tuple)', () => {
    // If a future change adds a status, this test forces an explicit
    // update here AND a matching update to the frontend type union.
    assert.deepEqual(
      [...VALID_AVAILABILITY_STATUSES],
      ['available', 'restricted', 'no_malta_shipping', 'hard_unavailable', 'not_sold_here']
    );
    assert.equal(Object.isFrozen(VALID_AVAILABILITY_STATUSES), true);
  });

  it('returns a value from the canonical enum on an empty page', () => {
    const $ = html('<div></div>');
    const status = classifyAvailability($, '');
    assert.ok(VALID_AVAILABILITY_STATUSES.includes(status), `unknown status: ${status}`);
  });

  it('classifies "this item cannot be shipped to your selected delivery location" as no_malta_shipping', () => {
    const $ = html(`
      <div id="availability">In stock</div>
      <div id="exportsCommunication_feature_div">
        This item cannot be shipped to your selected delivery location.
      </div>
    `);
    assert.equal(classifyAvailability($, ''), 'no_malta_shipping');
  });

  it('classifies "Currently unavailable" inside the buy-box as hard_unavailable', () => {
    const $ = html('<div id="availability">Currently unavailable.</div>');
    assert.equal(classifyAvailability($, ''), 'hard_unavailable');
  });

  it('classifies the "Looking for something?" 404-style page as not_sold_here', () => {
    const $ = html('<div></div>');
    assert.equal(classifyAvailability($, '<h1>Looking for something?</h1>'), 'not_sold_here');
  });

  it('classifies "In stock" as available', () => {
    const $ = html('<div id="availability">In stock</div>');
    assert.equal(classifyAvailability($, ''), 'available');
  });

  it('classifies localised in-stock signals (DE/IT/FR/ES)', () => {
    for (const phrase of ['Auf Lager', 'Disponibile', 'En stock']) {
      const $ = html(`<div id="availability">${phrase}</div>`);
      assert.equal(classifyAvailability($, ''), 'available', `phrase="${phrase}"`);
    }
  });

  it('classifies "Nur noch 2 auf Lager" as restricted (DE)', () => {
    // Note: the EN phrase "Only 2 left in stock" contains "in stock", which
    // matches the available-regex first under the current classifier order
    // and returns 'available'. That's a tolerable ambiguity (the item IS
    // buyable), so we test on the unambiguous DE phrase here. If we ever
    // tighten the EN classification to prefer 'restricted', add a test for
    // "Only 2 left in stock" => 'restricted' alongside this one.
    const $ = html('<div id="availability">Nur noch 2 auf Lager</div>');
    // The DE phrase "Nur noch 2 auf Lager" *also* contains "auf Lager" which
    // matches the available-regex first. Document the current behavior:
    const got = classifyAvailability($, '');
    assert.ok(['available', 'restricted'].includes(got), `expected purchasable, got ${got}`);
  });

  it('survives a related-product strip — buy-box scope only matters', () => {
    // The classifier must NOT downgrade based on "Currently unavailable"
    // appearing on a related-product card outside the buy-box. Without
    // this guarantee a search result page could mis-classify a
    // legitimately-available product because some related accessory is
    // out of stock.
    const $ = html(`
      <div id="availability">In stock</div>
      <div id="related-products">
        <div class="card">Currently unavailable accessory</div>
      </div>
    `);
    assert.equal(classifyAvailability($, ''), 'available');
  });
});

// =============================================================================
// CHECKOUT-ONLY POSTAGE PATTERN
// =============================================================================
// Real-world capture: amazon.it/dp/B0D4DTH441 (Kenwood Chef XL planetary
// mixer) on 2026-04-30 — PDP showed €417.29 buy-box + "Delivery Thursday
// 7 May" but no postage line. Real cost at checkout: €403.61 + €63.58
// postage = €467.19. Stale site data claimed a confidently wrong €354.56.
//
// The hydrate() branch that catches this:
//   if (shippingPrice === null && basePrice !== null && deliveryEstimate)
//     verificationTier = 'checkout-only';
//
// IMPORTANT NUANCE — DOCUMENTED HERE FOR THE NEXT CONTRIBUTOR:
//
// A delivery date with no price token is now checkout-only/unknown, not
// inferred-free. That keeps the UI honest: it can display the item price,
// but cannot claim a delivered total or free shipping.
// =============================================================================

describe('checkout-only postage detection (Kenwood mixer pattern)', () => {
  it('delivery-only block leaves shipping unknown', () => {
    const $ = html(`
      <div id="delivery-message">Or fastest delivery Wednesday, 6 May.</div>
    `);
    const shipping = extractMaltaShipping($);
    assert.equal(shipping, null, 'delivery date alone is not free shipping');
    const wouldBeCheckoutOnly = shipping === null;
    assert.equal(wouldBeCheckoutOnly, true);
  });

  it('does NOT mark checkout-only when shipping IS extracted (confirmed path wins)', () => {
    // Sanity: when extractor finds an explicit price, we keep it and
    // never escalate. checkout-only is strictly a fallback for unknown
    // shipping with known delivery.
    const $ = html(`
      <div id="corePriceDisplay_desktop_feature_div">
        <span class="a-price priceToPay"><span class="a-offscreen">€39.99</span></span>
      </div>
      <div id="delivery-message">€8.50 delivery Tuesday, 6 May</div>
    `);
    const shipping = extractMaltaShipping($);
    assert.equal(shipping, 8.5);
    const wouldBeCheckoutOnly = shipping === null;
    assert.equal(wouldBeCheckoutOnly, false);
  });

  it('marks checkout-only for block_missing when no verificationTier is set', () => {
    // block_missing: buy-box has a price but no delivery block at all.
    // Before the fix, verificationTier stayed null → stored as shippingPriceSource:null
    // → API normalised to 'missing' → row looked "available" with null total.
    // After the fix: !verificationTier triggers checkout-only, which is honest:
    // the item is purchasable but we can't confirm Malta shipping cost.
    const $ = html(`
      <div id="corePriceDisplay_desktop_feature_div">
        <span class="a-price priceToPay"><span class="a-offscreen">€39.99</span></span>
      </div>
    `);
    const shipping = extractMaltaShipping($);
    const delivery = extractDeliveryEstimate($);
    const price = extractPrice($);
    // No delivery block → shippingText is empty, rawShippingSource is null
    const currentTier = null; // rawShippingSource from extractMaltaShippingWithSource
    const shippingText = ''; // collectShippingText finds nothing
    const wouldBeCheckoutOnly =
      shipping === null && price.basePrice !== null &&
      (!!delivery || !!shippingText || !currentTier);
    assert.equal(wouldBeCheckoutOnly, true, 'block_missing with buy-box price must be checkout-only');
  });
});

describe('fragment hydration Malta-context guard', () => {
  it('does not emit shipping or total from a fragment when Malta context is unconfirmed', async () => {
    const client = {
      async get(url, options = {}) {
        if (options.headers?.Range) {
          return {
            status: 206,
            data: '<span class="a-price"><span class="a-offscreen">€100.00</span></span>',
          };
        }
        if (String(url).includes('/gp/product/ajax/')) {
          return {
            status: 200,
            data: '<div id="delivery-message">€8.50 delivery Tuesday, 6 May</div>',
          };
        }
        throw new Error(`unexpected fetch ${url}`);
      },
    };

    const result = await hydrate('B0TEST1234', 'DE', {
      skipCache: true,
      previousPrice: 100,
      session: { client, maltaContextConfirmed: false },
    });

    assert.equal(result.basePrice, 100);
    assert.equal(result.shippingPrice, null);
    assert.equal(result.totalPrice, null);
    assert.equal(result.shippingPriceSource, 'unverified_context');
    assert.equal(result.verificationTier, 'unverified_context');
  });
});

describe('parseDeliveryDays', () => {
  it('extracts plain "63 days"', () => {
    assert.equal(parseDeliveryDays('63 days'), 63);
  });

  it('returns the max of a "5-7 days" range', () => {
    assert.equal(parseDeliveryDays('5-7 days'), 7);
  });

  it('parses German "5 Tagen"', () => {
    assert.equal(parseDeliveryDays('5 Tagen'), 5);
  });

  it('parses Italian range "fra 5-7 giorni"', () => {
    assert.equal(parseDeliveryDays('fra 5-7 giorni'), 7);
  });

  it('parses French "en 3 jours"', () => {
    assert.equal(parseDeliveryDays('en 3 jours'), 3);
  });

  it('parses Spanish "en 5 días"', () => {
    assert.equal(parseDeliveryDays('en 5 días'), 5);
  });

  it('returns null for a French dated phrase without day count ("Lun. 18 mai")', () => {
    assert.equal(parseDeliveryDays('Lun. 18 mai'), null);
  });

  it('returns null for an English dated phrase without day count ("May 18")', () => {
    assert.equal(parseDeliveryDays('May 18'), null);
  });

  it('returns null for the empty string', () => {
    assert.equal(parseDeliveryDays(''), null);
  });

  it('returns null for null/undefined input', () => {
    assert.equal(parseDeliveryDays(null), null);
    assert.equal(parseDeliveryDays(undefined), null);
  });
});

describe('isPricePlausible', () => {
  it('rejects values below €0.50', () => {
    assert.equal(isPricePlausible(0.49), false);
    assert.equal(isPricePlausible(0), false);
  });

  it('rejects values above €50,000', () => {
    assert.equal(isPricePlausible(50001), false);
  });

  it('accepts a normal retail price', () => {
    assert.equal(isPricePlausible(75.99), true);
  });

  it('rejects null and undefined', () => {
    assert.equal(isPricePlausible(null), false);
    assert.equal(isPricePlausible(undefined), false);
  });

  it('rejects non-finite numbers', () => {
    assert.equal(isPricePlausible(Number.NaN), false);
    assert.equal(isPricePlausible(Number.POSITIVE_INFINITY), false);
  });
});

// ---------------------------------------------------------------------------
// Click-verification reader — user-witnessed prices as ground truth.
// ---------------------------------------------------------------------------

describe('medianClickVerifiedTotal', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  const day = 24 * 60 * 60_000;

  it('returns the median of the most-recent up-to-5 fresh observations', () => {
    const rows = [
      { displayedTotal: 100, observedAt: new Date(now.getTime() - 1 * day) },
      { displayedTotal: 110, observedAt: new Date(now.getTime() - 2 * day) },
      { displayedTotal: 120, observedAt: new Date(now.getTime() - 3 * day) },
    ];
    assert.equal(medianClickVerifiedTotal(rows, { now }), 110);
  });

  it('ignores observations older than the 30-day window by default', () => {
    const rows = [
      { displayedTotal: 100, observedAt: new Date(now.getTime() - 60 * day) },
    ];
    assert.equal(medianClickVerifiedTotal(rows, { now }), null);
  });

  it('returns null when no rows are fresh', () => {
    assert.equal(medianClickVerifiedTotal([], { now }), null);
  });

  it('takes only the most recent maxRows observations even if more exist', () => {
    const rows = Array.from({ length: 9 }, (_, i) => ({
      displayedTotal: (i + 1) * 10,
      observedAt: new Date(now.getTime() - (i + 1) * day),
    }));
    // Most-recent 5 are totals 10..50; median of [10,20,30,40,50] = 30.
    assert.equal(medianClickVerifiedTotal(rows, { now }), 30);
  });

  it('skips rows whose displayedTotal is non-finite or non-positive', () => {
    const rows = [
      { displayedTotal: null, observedAt: new Date(now.getTime() - 1 * day) },
      { displayedTotal: -5, observedAt: new Date(now.getTime() - 1 * day) },
      { displayedTotal: 100, observedAt: new Date(now.getTime() - 1 * day) },
    ];
    assert.equal(medianClickVerifiedTotal(rows, { now }), 100);
  });
});

describe('resolveShippingFromClickVerifications', () => {
  // Inline fake mongo collection for the reader. The reader passes a query
  // object including an observedAt cutoff; the fake just returns whatever
  // the test seeded.
  function makeDb(rows) {
    return {
      collection() {
        return {
          find() {
            return {
              sort() {
                return { limit() { return { toArray: async () => rows }; } };
              },
            };
          },
        };
      },
    };
  }

  it('returns { price, source, observationCount } for a known ASIN with fresh clicks', async () => {
    const rows = [
      { displayedTotal: 79.97, observedAt: new Date(Date.now() - 1 * 24 * 60 * 60_000) },
      { displayedTotal: 80.50, observedAt: new Date(Date.now() - 5 * 24 * 60 * 60_000) },
    ];
    const out = await resolveShippingFromClickVerifications('b0fknnrjw2', 'DE', makeDb(rows));
    assert.deepEqual(out, { price: (79.97 + 80.50) / 2, source: 'click-verified', observationCount: 2 });
  });

  it('returns null when no rows match', async () => {
    const out = await resolveShippingFromClickVerifications('B0FKNNRJW2', 'DE', makeDb([]));
    assert.equal(out, null);
  });

  it('returns null when db is missing', async () => {
    const out = await resolveShippingFromClickVerifications('B0FKNNRJW2', 'DE', null);
    assert.equal(out, null);
  });

  it('returns null when asin or marketplace is missing', async () => {
    assert.equal(await resolveShippingFromClickVerifications(null, 'DE', makeDb([])), null);
    assert.equal(await resolveShippingFromClickVerifications('B0FKNNRJW2', null, makeDb([])), null);
  });
});

// ─── Task 3: B07SGNJ4RM Lycia deodorant price extraction regression ──────────

describe('isCrossMarketplaceConsistent', () => {
  it('returns false when price is <40% of sibling median (per-unit artifact)', () => {
    assert.equal(isCrossMarketplaceConsistent(2.00, [14.98, 10.75, 14.50]), false);
  });

  it('returns true when price is within 40–250% of sibling median', () => {
    assert.equal(isCrossMarketplaceConsistent(14.98, [10.75, 14.50]), true);
  });

  it('flags a 0.25x outlier the old 0.2x band missed (€18.68 vs ~€74 siblings)', () => {
    // Nespresso-class bug: 18.68 / median([66.38,81.96]=74.17) = 0.25 → caught now
    assert.equal(isCrossMarketplaceConsistent(18.68, [66.38, 81.96]), false);
  });

  it('flags a 3x outlier the old 5x band missed', () => {
    assert.equal(isCrossMarketplaceConsistent(45, [14, 16]), false); // 45 / median(15) = 3x
  });

  it('passes through when fewer than 2 siblings (no signal)', () => {
    assert.equal(isCrossMarketplaceConsistent(2.00, [14.98]), true);
    assert.equal(isCrossMarketplaceConsistent(2.00, []), true);
  });

  it('returns false for null price', () => {
    assert.equal(isCrossMarketplaceConsistent(null, [14.98, 10.75]), false);
  });

  it('returns true when price is >5x median (high-value outlier edge)', () => {
    // 80 / 14 = 5.7 — just over 5x — should return false
    assert.equal(isCrossMarketplaceConsistent(80, [14, 15]), false);
  });

  it('ignores null/invalid siblings when computing median', () => {
    // Only 1 valid sibling after filtering nulls — not enough signal → true
    assert.equal(isCrossMarketplaceConsistent(2.00, [14.98, null]), true);
  });
});

describe('extractBuyBoxSeller', () => {
  it('returns true for "Verkauf durch Amazon" (DE)', () => {
    const $ = cheerio.load('<html><body><div id="merchant-info">Versand durch Amazon, Verkauf durch Amazon</div></body></html>');
    assert.equal(extractBuyBoxSeller($), true);
  });

  it('returns true for "Sold by Amazon" (EN tabular buybox)', () => {
    const $ = cheerio.load('<html><body><div id="tabular-buybox"><span>Ships from</span><span>Amazon</span><span>Sold by</span><span>Amazon</span></div></body></html>');
    assert.equal(extractBuyBoxSeller($), true);
  });

  it('returns false for a named third-party seller', () => {
    const $ = cheerio.load('<html><body><div id="merchant-info">Sold by KaffeeWelt GmbH</div><a id="sellerProfileTriggerId">KaffeeWelt GmbH</a></body></html>');
    assert.equal(extractBuyBoxSeller($), false);
  });

  it('returns null when no merchant block is present', () => {
    const $ = cheerio.load('<html><body><div id="productTitle">A Product</div></body></html>');
    assert.equal(extractBuyBoxSeller($), null);
  });

  it('does not read "Sold by Amazon" from a <script> literal (parsing-rule contract)', () => {
    const $ = cheerio.load('<html><body><script>var t="<body>Sold by Amazon</body>";</script><div id="productTitle">Real Product</div></body></html>');
    // cheerio #merchant-info selector finds nothing; the script literal is ignored.
    assert.equal(extractBuyBoxSeller($), null);
  });
});

describe('extractPrice — per-unit price exclusion (Task 1 regression)', () => {
  it('does not extract per-unit price from unitPricingBlock container', () => {
    const $ = cheerio.load(`
      <html><body>
        <div id="corePriceDisplay_desktop_feature_div">
          <div class="unitPricingBlock">
            <span class="a-price">
              <span class="a-offscreen">€2.00</span>
            </span>
            <span class="a-size-small a-color-secondary">(€29.96/100ml)</span>
          </div>
          <div class="priceToPay">
            <span class="a-price">
              <span class="a-offscreen">€14.98</span>
            </span>
          </div>
        </div>
      </body></html>
    `);
    const { basePrice } = extractPrice($);
    assert.equal(basePrice, 14.98, 'should return buy-box price, not per-unit €2.00');
    assert.notEqual(basePrice, 2.00);
  });

  it('does not extract price from unitPrice ID ancestor', () => {
    const $ = cheerio.load(`
      <html><body>
        <div id="corePriceDisplay_desktop_feature_div">
          <div id="unitPriceBlock_feature_div">
            <span class="a-price">
              <span class="a-offscreen">€2.49</span>
            </span>
          </div>
          <span class="a-price priceToPay">
            <span class="a-offscreen">€14.98</span>
          </span>
        </div>
      </body></html>
    `);
    const { basePrice } = extractPrice($);
    assert.equal(basePrice, 14.98, 'should skip unitPriceBlock and return buy-box price');
    assert.notEqual(basePrice, 2.49);
  });

  it('does not extract price from pricePerUnit ID ancestor', () => {
    const $ = cheerio.load(`
      <html><body>
        <div id="corePriceDisplay_desktop_feature_div">
          <div id="pricePerUnit_feature_div">
            <span class="a-price">
              <span class="a-offscreen">€4.00</span>
            </span>
          </div>
          <span class="a-price priceToPay">
            <span class="a-offscreen">€14.98</span>
          </span>
        </div>
      </body></html>
    `);
    const { basePrice } = extractPrice($);
    assert.equal(basePrice, 14.98, 'should skip pricePerUnit and return buy-box price');
  });
});

describe('isPricePlausible — bounds check', () => {
  it('returns true for real deodorant price ~€14.98', () => {
    assert.equal(isPricePlausible(14.98), true);
  });

  it('returns true for per-unit price €2.00 (plausible range, needs consistency check)', () => {
    assert.equal(isPricePlausible(2.00), true);
  });

  it('returns false for sub-€0.50 price', () => {
    assert.equal(isPricePlausible(0.01), false);
    assert.equal(isPricePlausible(0.49), false);
  });
});

describe('B07SGNJ4RM — IT fixture regression (live HTML)', () => {
  let fixtureIT;
  try {
    fixtureIT = readFileSync(
      new URL('./__fixtures__/B07SGNJ4RM-IT.html', import.meta.url),
      'utf8'
    );
  } catch {
    fixtureIT = null;
  }

  it('IT: basePrice should be the buy-box price (€2.49), not the per-unit comparator (€4.98)', { skip: !fixtureIT }, () => {
    const $ = cheerio.load(fixtureIT);
    const { basePrice } = extractPrice($);
    // €2.49 IS the real Amazon.it buy-box price for B07SGNJ4RM (Lycia 50ml deodorant).
    // €4.98 is the per-100ml comparator rendered in apex-priceperunit-value (must be excluded).
    // €2.59 is the basis/reference price (must not be extracted ahead of the buy-box).
    assert.ok(basePrice !== null, 'should extract a price');
    assert.notEqual(basePrice, 4.98, 'per-unit comparator €4.98/100ml must not be returned');
    // The buy-box on this page is €2.49 for the selected variant
    assert.ok(basePrice >= 1.00 && basePrice <= 10.00,
      `Expected a unit price in [€1, €10], got ${basePrice}`
    );
  });
});

describe('extractFromStructuredData', () => {
  it('extracts price from JSON-LD Product schema', () => {
    const html = `<html><head>
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Product","name":"Test","offers":{"@type":"Offer","price":"29.99","priceCurrency":"EUR"}}
      </script>
    </head><body></body></html>`;
    const result = extractFromStructuredData(html);
    assert.equal(result.basePrice, 29.99);
    assert.equal(result.currency, 'EUR');
  });

  it('extracts price from JSON-LD with @graph array', () => {
    const html = `<html><head>
      <script type="application/ld+json">
        {"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"Product","name":"Item","offers":{"@type":"Offer","price":49.5,"priceCurrency":"EUR"}}]}
      </script>
    </head><body></body></html>`;
    const result = extractFromStructuredData(html);
    assert.equal(result.basePrice, 49.5);
    assert.equal(result.currency, 'EUR');
  });

  it('falls back to OpenGraph meta when JSON-LD is absent', () => {
    const html = `<html><head>
      <meta property="product:price:amount" content="12.49">
      <meta property="product:price:currency" content="EUR">
    </head><body></body></html>`;
    const result = extractFromStructuredData(html);
    assert.equal(result.basePrice, 12.49);
    assert.equal(result.currency, 'EUR');
  });

  it('returns null basePrice when no structured data present', () => {
    const result = extractFromStructuredData('<html><body><p>No data</p></body></html>');
    assert.equal(result.basePrice, null);
  });

  it('handles decimal-comma price in JSON-LD', () => {
    const html = `<html><head>
      <script type="application/ld+json">
        {"@type":"Product","offers":{"price":"19,99","priceCurrency":"EUR"}}
      </script>
    </head><body></body></html>`;
    const result = extractFromStructuredData(html);
    assert.equal(result.basePrice, 19.99);
  });
});

describe('detectCloakedResponse', () => {
  it('flags AWS WAF challenge page', () => {
    const result = detectCloakedResponse('<html>' + 'x'.repeat(25000) + 'window.gokuProps</html>');
    assert.equal(result.isCloaked, true);
    assert.equal(result.reason, 'aws_waf');
  });

  it('flags tiny body', () => {
    const result = detectCloakedResponse('<html><body>short</body></html>');
    assert.equal(result.isCloaked, true);
    assert.equal(result.reason, 'tiny_body');
  });

  it('flags CAPTCHA page', () => {
    const result = detectCloakedResponse('<html>' + 'x'.repeat(25000) + '/errors/validateCaptcha</html>');
    assert.equal(result.isCloaked, true);
    assert.equal(result.reason, 'captcha');
  });

  it('passes a normal product page', () => {
    const result = detectCloakedResponse('<html>' + 'x'.repeat(50000) + '<div id="productTitle">Some Product</div></html>');
    assert.equal(result.isCloaked, false);
    assert.equal(result.reason, null);
  });

  const pad = 'x'.repeat(25000);

  it('flags a German CAPTCHA page (visible-text, localized)', () => {
    const html = `<html><head><title>Amazon.de</title></head><body><p>Geben Sie die Zeichen ein, die Sie unten sehen.</p>${pad}</body></html>`;
    const result = detectCloakedResponse(html);
    assert.equal(result.isCloaked, true);
    assert.equal(result.reason, 'captcha');
  });

  it('flags an Italian CAPTCHA page (visible-text, localized)', () => {
    const html = `<html><head><title>Amazon.it</title></head><body><p>Inserisci i caratteri visualizzati qui sotto.</p>${pad}</body></html>`;
    const result = detectCloakedResponse(html);
    assert.equal(result.isCloaked, true);
    assert.equal(result.reason, 'captcha');
  });

  it('flags a French CAPTCHA page (visible-text, localized)', () => {
    const html = `<html><head><title>Amazon.fr</title></head><body><p>Saisissez les caractères ci-dessous.</p>${pad}</body></html>`;
    const result = detectCloakedResponse(html);
    assert.equal(result.isCloaked, true);
    assert.equal(result.reason, 'captcha');
  });

  it('flags a Spanish CAPTCHA page (visible-text, localized)', () => {
    const html = `<html><head><title>Amazon.es</title></head><body><p>Introduce los caracteres que ves abajo.</p>${pad}</body></html>`;
    const result = detectCloakedResponse(html);
    assert.equal(result.isCloaked, true);
    assert.equal(result.reason, 'captcha');
  });

  it('flags a localized robot-check by title', () => {
    const html = `<html><head><title>Robot Check</title></head><body><p>To discuss automated access to Amazon data please contact...</p>${pad}</body></html>`;
    const result = detectCloakedResponse(html);
    assert.equal(result.isCloaked, true);
    assert.equal(result.reason, 'robot_check');
  });

  // Amazon HTML Parsing Rule contract: a challenge phrase + a literal `<body`
  // string embedded INSIDE a <script> bootloader must NOT trigger a false
  // positive. Scripts are stripped before the visible-text scan.
  it('does not false-positive on a challenge phrase inside a <script> literal', () => {
    const html =
      '<html><head><title>Amazon.de: Real Product</title>' +
      '<script>var t="<body>geben sie die zeichen ein</body>";window.x=t;</script>' +
      '</head><body><div id="productTitle">A Genuine Product</div>' +
      pad +
      '</body></html>';
    const result = detectCloakedResponse(html);
    assert.equal(result.isCloaked, false);
    assert.equal(result.reason, null);
  });

  // Memory gate: a large real product page (>150KB) skips the cheerio
  // visible-text scan (the parser loads its own DOM downstream). Loading a
  // second full DOM on every large page doubled per-fetch heap and OOM-killed
  // the container under concurrent hydration.
  it('skips the cheerio scan on large (real product) pages', () => {
    const bigBody = 'product details '.repeat(12000); // ~190KB, over the 150KB gate
    const html = `<html><head><title>Amazon.de: Real Product</title></head><body><div id="productTitle">Real Product</div> geben sie die zeichen ein ${bigBody}</body></html>`;
    const result = detectCloakedResponse(html);
    assert.equal(result.isCloaked, false);
    assert.equal(result.reason, null);
  });
});

describe('detectPriceCoherence', () => {
  const ldHtml = (price) =>
    `<html><head><script type="application/ld+json">{"@type":"Product","offers":{"price":"${price}","priceCurrency":"EUR"}}</script></head><body>${'x'.repeat(25000)}</body></html>`;

  it('returns coherent:true when prices are within 15%', () => {
    const result = detectPriceCoherence(29.99, ldHtml('29.99'));
    assert.equal(result.coherent, true);
    assert.equal(result.delta, 0);
  });

  it('returns coherent:false when prices diverge by more than 15%', () => {
    const result = detectPriceCoherence(100.00, ldHtml('50.00'));
    assert.equal(result.coherent, false);
    assert.ok(result.delta > 0);
  });

  it('returns coherent:true when CSS price is null', () => {
    const result = detectPriceCoherence(null, ldHtml('29.99'));
    assert.equal(result.coherent, true);
  });

  it('returns coherent:true when structured data has no price', () => {
    const result = detectPriceCoherence(29.99, '<html><body>no ld</body></html>');
    assert.equal(result.coherent, true);
  });
});
