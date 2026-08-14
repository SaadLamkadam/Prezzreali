import { describe, expect, it } from 'vitest';
import { extractAsinFromUrl, getProductPath } from './seo';

describe('product URL helpers', () => {
  it('extracts ASIN from canonical slug URLs', () => {
    expect(extractAsinFromUrl('sony-headphones-B0ABC12345')).toBe('B0ABC12345');
  });

  it('extracts ASIN from bare product URLs used by older result cards', () => {
    expect(extractAsinFromUrl('B0ABC12345')).toBe('B0ABC12345');
  });

  it('builds the product identity route with lowercase ASIN', () => {
    expect(getProductPath('B0ABC12345', 'Sony WH-1000XM5 Headphones')).toBe(
      '/product/b0abc12345'
    );
  });
});
