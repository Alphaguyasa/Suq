import { expect, test } from '@playwright/test';
import { PRODUCTS, goOffline, pay, readLocal, scan, searchBox, setupShop, t, waitForServiceWorker } from './helpers';

/**
 * A cashier who opens Products to check a price, or whose till locks, comes
 * back to the sale they were ringing up. Offline too, where a link is a full
 * page load and nothing in memory survives it.
 */
test('a half-rung sale is still there after looking at another page', async ({ context, page }) => {
  await setupShop(page);
  await waitForServiceWorker(page);
  const line = page.getByRole('button', { name: `${t.sell.oneMore} ${PRODUCTS[0].name}` });

  await scan(page, [PRODUCTS[0].barcode, PRODUCTS[1].barcode]);
  await page.getByRole('link', { name: t.nav.products }).click();
  await expect(searchBox(page)).toHaveCount(0);
  await page.getByRole('link', { name: t.nav.sell }).click();
  await expect(line).toBeVisible();

  await goOffline(context);
  await page.reload();
  await expect(line).toBeVisible();

  // Paid once, and gone: the next customer starts with an empty cart.
  await pay(page);
  expect(await readLocal(page, 'sales')).toHaveLength(1);
  expect(await readLocal(page, 'sale_items')).toHaveLength(2);
  await page.reload();
  await expect(page.getByText(t.sell.cartEmpty, { exact: true })).toBeVisible();
});

test('F4 held down is one sale', async ({ page }) => {
  await setupShop(page);
  await scan(page, [PRODUCTS[0].barcode]);

  // A held key repeats: Playwright marks every down after the first as a repeat.
  for (let i = 0; i < 5; i += 1) await page.keyboard.down('F4');
  await page.keyboard.up('F4');

  await expect(page.getByText(t.sell.cartEmpty, { exact: true })).toBeVisible();
  expect(await readLocal(page, 'sales')).toHaveLength(1);
});
