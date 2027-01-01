import type { Product } from './db/schema';

/**
 * Letters that sound the same in Amharic and are typed for one another: a
 * product saved as ዓሣ is searched as አሳ. Each family is a row of seven or
 * eight vowels in the same order, so a whole row moves by one distance.
 */
const SAME_SOUND: [from: number, to: number, distance: number][] = [
  [0x1210, 0x1217, 0x1200 - 0x1210], // ሐ -> ሀ
  [0x1280, 0x1287, 0x1200 - 0x1280], // ኀ -> ሀ
  [0x1220, 0x1227, 0x1230 - 0x1220], // ሠ -> ሰ
  [0x12d0, 0x12d6, 0x12a0 - 0x12d0], // ዐ -> አ
  [0x1340, 0x1346, 0x1338 - 0x1340], // ፀ -> ጸ
];

/** Lower case, with every letter above written one way. For comparing, never for showing. */
export function searchKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u1200-\u1357]/g, (letter) => {
      const code = letter.charCodeAt(0);
      const row = SAME_SOUND.find(([from, to]) => code >= from && code <= to);
      return row ? String.fromCharCode(code + row[2]) : letter;
    })
    // The first and the fourth letter of these two rows sound alike as well.
    .replace(/ሃ/g, 'ሀ')
    .replace(/ኣ/g, 'አ');
}

/** Does a product's name, in either language, or its barcode contain what was typed? */
export function productMatcher(term: string): (product: Product) => boolean {
  const needle = searchKey(term.trim());

  return (product) =>
    searchKey(product.name_am).includes(needle) ||
    searchKey(product.name).includes(needle) ||
    (product.barcode?.toLowerCase().includes(needle) ?? false);
}
