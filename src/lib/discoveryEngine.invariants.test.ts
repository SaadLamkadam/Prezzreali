import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverProducts } from '@/lib/discoveryEngine';

describe('Discovery Invariants', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('never returns a product without an explicit ASIN', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      text: async () => `
        <html><body>
          <div data-component-type="s-search-result" data-asin="">
            <h2><a><span>Apple iPhone Unknown</span></a></h2>
          </div>
          <div data-component-type="s-search-result" data-asin="SHORT123">
            <h2><a><span>Apple iPhone Invalid ASIN</span></a></h2>
          </div>
          <div data-component-type="s-search-result" data-asin="B0DHF4Z89H">
            <h2><a><span>Apple iPhone 15 Pro</span></a></h2>
            <img class="s-image" src="https://example.com/iphone.jpg" />
          </div>
        </body></html>
      `,
    } as Response);

    const result = await discoverProducts('iphone', ['de']);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].asin).toBe('B0DHF4Z89H');
  });

  it('discovery results never include prices', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      text: async () => `
        <html><body>
          <div data-component-type="s-search-result" data-asin="B0DHF4Z89H">
            <h2><a><span>Apple iPhone 15 Pro</span></a></h2>
            <img class="s-image" src="https://example.com/iphone.jpg" />
          </div>
        </body></html>
      `,
    } as Response);

    const result = await discoverProducts('iphone', ['de']);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).not.toHaveProperty('price');
    expect(result.candidates[0]).not.toHaveProperty('base_price');
    expect(result.candidates[0]).not.toHaveProperty('total_price_eur');
  });

  it('ignores accessories, bundles, and refurbished items', async () => {
    vi.stubEnv('VITE_SCRAPER_ENDPOINT', 'http://localhost:5000/api/discover');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            asin: 'B0GOOD0001',
            title: 'Anker Prime Power Bank',
            image: 'https://example.com/powerbank.jpg',
            marketplace: 'de',
            sourceMarketplaces: ['de'],
          },
          {
            asin: 'B0BAD00001',
            title: 'Anker - Funda de silicona para Soundcore',
            image: 'https://example.com/funda.jpg',
            marketplace: 'es',
            sourceMarketplaces: ['es'],
          },
          {
            asin: 'B0BAD00002',
            title: 'Anker Charger Bundle (Refurbished)',
            image: 'https://example.com/charger.jpg',
            marketplace: 'de',
            sourceMarketplaces: ['de'],
          },
        ],
      }),
    } as Response);

    const result = await discoverProducts('anker', ['de', 'es']);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].asin).toBe('B0GOOD0001');
  });
});
