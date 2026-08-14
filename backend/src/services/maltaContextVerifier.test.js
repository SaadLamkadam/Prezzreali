/**
 * Tests for the Malta-context page validator.
 *
 * Pure regex scan over an HTML body. We assert that real-world delivery-
 * banner phrasing in EN/DE/IT/FR/ES classifies as 'confirmed' and that
 * the existing "non-deliverable" patterns classify as 'rejected'.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyMaltaPageContext,
  isMaltaPageContextConfirmed,
  recordPageContextOutcome,
  getPageContextStats,
  _resetPageContextCountersForTests,
} from './maltaContextVerifier.js';

describe('classifyMaltaPageContext — confirmed', () => {
  it('matches the English banner "Deliver to Malta"', () => {
    const { verdict } = classifyMaltaPageContext('<div>Deliver to Malta 1234</div>');
    assert.equal(verdict, 'confirmed');
  });

  it('matches the German banner "Lieferung nach Malta"', () => {
    const { verdict } = classifyMaltaPageContext('<div>Lieferung nach Malta · VLT 1112</div>');
    assert.equal(verdict, 'confirmed');
  });

  it('matches the Italian banner "Spedizione a Malta"', () => {
    const { verdict } = classifyMaltaPageContext('Spedizione a Malta confermata');
    assert.equal(verdict, 'confirmed');
  });

  it('matches the French banner "Livraison à Malta"', () => {
    const { verdict } = classifyMaltaPageContext('Livraison à Malta dans 10 jours');
    assert.equal(verdict, 'confirmed');
  });

  it('matches the Spanish banner "Envío a Malta"', () => {
    const { verdict } = classifyMaltaPageContext('Envío a Malta gratis');
    assert.equal(verdict, 'confirmed');
  });
});

describe('classifyMaltaPageContext — rejected', () => {
  it('matches the English negative "We do not deliver to Malta"', () => {
    const { verdict } = classifyMaltaPageContext('We do not deliver to Malta.');
    assert.equal(verdict, 'rejected');
  });

  it('matches the localized DE/IT/FR/ES negatives', () => {
    assert.equal(classifyMaltaPageContext('Lieferung nach Malta nicht möglich').verdict, 'rejected');
    assert.equal(classifyMaltaPageContext('Articolo non spedibile a Malta').verdict, 'rejected');
    assert.equal(classifyMaltaPageContext("Cet article ne peut pas être livré à Malta").verdict, 'rejected');
    assert.equal(classifyMaltaPageContext('Este artículo no se puede enviar a Malta').verdict, 'rejected');
  });

  it('rejected takes priority over confirmed when both phrases appear', () => {
    // Defensive — if Amazon ever ships a malformed page with both signals,
    // honesty dictates we trust the negative.
    const html = 'Deliver to Malta in 5 days. Note: We do not deliver to Malta yet.';
    assert.equal(classifyMaltaPageContext(html).verdict, 'rejected');
  });
});

describe('classifyMaltaPageContext — unknown', () => {
  it('returns unknown when neither signal is present', () => {
    assert.equal(classifyMaltaPageContext('Just a normal product page').verdict, 'unknown');
  });

  it('returns unknown for empty / non-string input', () => {
    assert.equal(classifyMaltaPageContext('').verdict, 'unknown');
    assert.equal(classifyMaltaPageContext(null).verdict, 'unknown');
    assert.equal(classifyMaltaPageContext(undefined).verdict, 'unknown');
  });

  it('skips the inline <script> preamble and finds markers in the body', () => {
    // Amazon PDPs ship ~200kB of bootloader JS in <head>; the old first-200kB
    // cap was scanning that JS and missing the actual delivery banner.
    // After the fix we slice from <body> onward, so a marker placed deep in
    // the body (past the JS preamble) classifies correctly.
    const jsPreamble = 'var aPageStart = (new Date()).getTime();'.repeat(8000);
    const html = `<html><head><script>${jsPreamble}</script></head><body><div id="contextualIngressPt">Deliver to Saad - VLT 1112 Malta</div></body></html>`;
    assert.equal(classifyMaltaPageContext(html).verdict, 'confirmed');
  });

  it('handles large bodies (>1MB) without crashing', () => {
    const padding = 'a'.repeat(1_500_000);
    const html = `<html><body>${padding} Lieferung nach Malta</body></html>`;
    // Marker is at the end of a 1.5MB body. Should still classify.
    assert.equal(classifyMaltaPageContext(html).verdict, 'confirmed');
  });
});

describe('isMaltaPageContextConfirmed', () => {
  it('returns true for confirmed, false for rejected, null for unknown', () => {
    assert.equal(isMaltaPageContextConfirmed('Lieferung nach Malta'), true);
    assert.equal(isMaltaPageContextConfirmed('We do not deliver to Malta'), false);
    assert.equal(isMaltaPageContextConfirmed('Generic body'), null);
  });
});

describe('counters + getPageContextStats', () => {
  beforeEach(() => _resetPageContextCountersForTests());

  it('starts with no observations and null degradedSessionRate', () => {
    const s = getPageContextStats();
    assert.equal(s.total, 0);
    assert.equal(s.degradedSessionRate, null);
  });

  it('computes degradedSessionRate as (rejected + unknown) / total', () => {
    recordPageContextOutcome('confirmed');
    recordPageContextOutcome('confirmed');
    recordPageContextOutcome('rejected');
    recordPageContextOutcome('unknown');
    const s = getPageContextStats();
    assert.equal(s.total, 4);
    assert.equal(s.confirmed, 2);
    assert.equal(s.rejected, 1);
    assert.equal(s.unknown, 1);
    assert.equal(s.degradedSessionRate, 0.5);
  });

  it('degradedSessionRate is 1.0 when every observation is non-confirmed', () => {
    recordPageContextOutcome('rejected');
    recordPageContextOutcome('unknown');
    assert.equal(getPageContextStats().degradedSessionRate, 1);
  });

  it('degradedSessionRate is 0 when every observation is confirmed', () => {
    for (let i = 0; i < 5; i++) recordPageContextOutcome('confirmed');
    assert.equal(getPageContextStats().degradedSessionRate, 0);
  });
});

describe('classifyMaltaPageContext — extended positive markers', () => {
  it('confirms on Maltese postcode (VLT 1112)', () => {
    assert.equal(classifyMaltaPageContext('<div>Deliver to Saad - VLT 1112</div>').verdict, 'confirmed');
  });

  it('confirms on alternative postcode prefixes (SLM, BKR, STJ, MSD)', () => {
    assert.equal(classifyMaltaPageContext('Ship to SLM 1234').verdict, 'confirmed');
    assert.equal(classifyMaltaPageContext('Address: BKR 0987').verdict, 'confirmed');
    assert.equal(classifyMaltaPageContext('Recipient at STJ 9876').verdict, 'confirmed');
    assert.equal(classifyMaltaPageContext('Postal MSD 3210').verdict, 'confirmed');
  });

  it('confirms on a bare city name like "Valletta" or "Birkirkara"', () => {
    assert.equal(classifyMaltaPageContext('Delivery to Valletta in 3 days').verdict, 'confirmed');
    assert.equal(classifyMaltaPageContext('Recipient: Birkirkara').verdict, 'confirmed');
    assert.equal(classifyMaltaPageContext('Address line: Sliema').verdict, 'confirmed');
  });

  it('still returns unknown when no Maltese marker of any kind is present', () => {
    assert.equal(classifyMaltaPageContext('Generic product description text').verdict, 'unknown');
    // Defensive: a Berlin / Hamburg address is NOT a Malta marker.
    assert.equal(classifyMaltaPageContext('Lieferung nach Hamburg in 2 Tagen').verdict, 'unknown');
  });
});

describe('unknownSamples ring buffer', () => {
  beforeEach(() => _resetPageContextCountersForTests());

  it('records up to UNKNOWN_SAMPLE_CAP snippets and rolls the oldest off', () => {
    // CAP is 20 by default in test env. Push 25 unknowns.
    for (let i = 0; i < 25; i++) {
      recordPageContextOutcome('unknown', `<html><body>sample ${i}</body></html>`);
    }
    const samples = getPageContextStats().unknownSamples;
    assert.equal(samples.length, 20, 'capped to 20');
    // The first 5 should have been dropped — the buffer holds samples 5..24.
    assert.match(samples[0].snippet, /sample 5\b/);
    assert.match(samples[samples.length - 1].snippet, /sample 24\b/);
  });

  it('strips HTML tags from the snippet for human readability', () => {
    recordPageContextOutcome('unknown', '<html><head><title>X</title></head><body><div class="x">hello world</div></body></html>');
    const snippet = getPageContextStats().unknownSamples[0].snippet;
    assert.ok(!snippet.includes('<'), 'no angle brackets');
    assert.match(snippet, /hello world/);
  });

  it('truncates each snippet to 300 chars', () => {
    const long = 'a'.repeat(2000);
    recordPageContextOutcome('unknown', long);
    assert.ok(getPageContextStats().unknownSamples[0].snippet.length <= 300);
  });

  it('does NOT collect samples for confirmed verdicts', () => {
    recordPageContextOutcome('confirmed', 'Deliver to Malta');
    assert.equal(getPageContextStats().unknownSamples.length, 0);
  });

  it('does NOT collect samples for rejected verdicts', () => {
    recordPageContextOutcome('rejected', 'We do not deliver to Malta');
    assert.equal(getPageContextStats().unknownSamples.length, 0);
  });

  it('tolerates missing html argument (back-compat with old call sites)', () => {
    recordPageContextOutcome('unknown'); // no html arg
    assert.equal(getPageContextStats().unknownSamples.length, 0, 'no sample stored when html is omitted');
    assert.equal(getPageContextStats().unknown, 1, 'counter still increments');
  });
});
