import { expect, test } from '@playwright/test';
import { PRODUCTS, searchBox, setupShop, t } from './helpers';

/**
 * A product taken off sale used to vanish from the product list as well, so
 * nobody could find it again to put it back on sale.
 */
test('a product taken off sale can be found and put back on sale', async ({ page }) => {
  await setupShop(page);
  const [water, bread, sugar] = PRODUCTS;
  const cards = page.locator('ul a[href*="/products/edit"]');
  const active = page.getByRole('checkbox');

  await page.goto('/products');
  await cards.filter({ hasText: bread.name_am }).click();
  await active.uncheck();
  await page.getByRole('button', { name: t.common.save }).click();
  await page.waitForURL('**/products');

  // Off the sale screen, still in the list: last, and labelled.
  await page.goto('/');
  await searchBox(page).fill(bread.name_am);
  await expect(page.getByRole('button', { name: new RegExp(bread.name_am) })).toHaveCount(0);
  await page.goto('/products');
  await expect(cards).toHaveCount(3);
  await expect(cards.last()).toContainText(bread.name_am);
  await expect(cards.last()).toContainText(t.products.inactive);
  await expect(cards.filter({ hasText: water.name_am })).not.toContainText(t.products.inactive);
  await expect(cards.filter({ hasText: sugar.name_am })).not.toContainText(t.products.inactive);

  await cards.last().click();
  await active.check();
  await page.getByRole('button', { name: t.common.save }).click();
  await page.waitForURL('**/products');
  await page.goto('/');
  await searchBox(page).fill(bread.name_am);
  await expect(page.getByRole('button', { name: new RegExp(bread.name_am) })).toHaveCount(1);
});
