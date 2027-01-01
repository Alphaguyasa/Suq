import { describe, expect, it } from 'vitest';
import type { Product } from './db/schema';
import { productMatcher, searchKey } from './search';

const product = (name_am: string, name = '', barcode: string | null = null) =>
  ({ name_am, name, barcode }) as Product;

describe('product search', () => {
  it('finds an Amharic name however its same-sounding letters are typed', () => {
    for (const [saved, typed] of [
      ['ዓሣ', 'አሳ'],
      ['አሳ', 'ዓሣ'],
      ['ፀጉር ቅባት', 'ጸጉር'],
      ['ሐር ጨርቅ', 'ሀር'],
      ['ሃር ጨርቅ', 'ሐር'],
      ['የኃይል መጠጥ', 'ሀይል'],
    ] as const) {
      expect(productMatcher(typed)(product(saved)), `${typed} finds ${saved}`).toBe(true);
    }
  });

  it('still tells different letters apart', () => {
    expect(productMatcher('ሳሙና')(product('ሻሙና'))).toBe(false);
    expect(productMatcher('ሁ')(product('ሀ'))).toBe(false);
  });

  it('finds by English name in any case and by part of the barcode', () => {
    expect(productMatcher(' ambo ')(product('አምቦ', 'Ambo Water'))).toBe(true);
    expect(productMatcher('6001')(product('አምቦ', 'Ambo Water', '600123'))).toBe(true);
    expect(productMatcher('coke')(product('አምቦ', 'Ambo Water', '600123'))).toBe(false);
  });

  it('leaves every other letter alone', () => {
    expect(searchKey('ቡና 1KG')).toBe('ቡና 1kg');
  });
});
