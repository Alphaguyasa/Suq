import { expect, test } from '@playwright/test';
import { setupShop } from './helpers';

/**
 * A small phone, or one set to a larger display size. The discount box and a
 * six-figure total ran past the edge, and the whole page slid sideways.
 */
for (const lang of ['am', 'en']) {
  test(`the sale screen fits a 320 pixel phone (${lang})`, async ({ page }) => {
    await setupShop(page);
    await page.goto('/settings');
    await page.locator('#lang').selectOption(lang);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(() => {
      const line = { product_id: 'x', name_am: 'ዘይት', name: 'Oil', unit: 'pcs', unit_price: 99_999_999, qty: 1 };
      sessionStorage.setItem(
        'suq.cart',
        JSON.stringify({ items: [line], discountMode: 'amount', discountInput: '' }),
      );
    });
    await page.goto('/');

    await expect(page.getByText('999,999.99').first()).toBeVisible();
    const tooWide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(tooWide).toBe(0);
  });
}
