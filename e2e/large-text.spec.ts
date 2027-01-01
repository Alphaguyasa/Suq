import { expect, test } from '@playwright/test';
import { PRODUCTS, scan, setupShop } from './helpers';

/**
 * The browser's text at twice the size, as someone with weak eyes sets it. The sync
 * pill, the discount box and the product buttons ran past the edge of a phone.
 */
for (const lang of ['am', 'en']) {
  test(`the main screens fit a phone with large text (${lang})`, async ({ page }) => {
    await setupShop(page);
    await page.goto('/');
    await scan(page, [PRODUCTS[0]!.barcode]);
    await page.goto('/settings');
    await page.locator('#lang').selectOption(lang);
    await page.setViewportSize({ width: 375, height: 800 });

    for (const path of ['/', '/products', '/sales', '/reports', '/settings']) {
      await page.goto(path);
      await expect(page.getByTestId('sync-pill')).toBeVisible();
      await expect(page.locator('main > *')).not.toHaveCount(0);
      const tooWide = await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
        return document.documentElement.scrollWidth - document.documentElement.clientWidth;
      });
      expect(tooWide, path).toBe(0);
    }
  });
}
