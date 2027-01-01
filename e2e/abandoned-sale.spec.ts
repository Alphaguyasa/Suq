import { expect, test } from '@playwright/test';
import { PRODUCTS, scan, setupShop, t } from './helpers';

/** A customer who walks away must leave nothing behind for the next one. */
for (const way of ['clear', 'remove'] as const) {
  test(`an abandoned sale leaves no discount and no money received (${way})`, async ({ page }) => {
    await setupShop(page);
    await page.goto('/');
    const discount = page.getByRole('textbox', { name: t.sell.discount });
    const received = page.getByLabel(t.sell.received);

    await scan(page, [PRODUCTS[0]!.barcode]);
    await discount.fill('5');
    await received.fill('500');

    if (way === 'clear') await page.getByRole('button', { name: t.sell.clear }).click();
    else await page.getByRole('button', { name: new RegExp(`^${t.sell.remove} `) }).click();

    await expect(page.getByText(t.sell.cartEmpty, { exact: true })).toBeVisible();
    await expect(discount).toHaveValue('');
    await expect(received).toHaveValue('');
  });
}
