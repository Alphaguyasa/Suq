import { expect, test } from '@playwright/test';
import { E2E_SUPABASE_URL } from '../playwright.config';
import { FakeSupabase } from './fake-supabase';
import { PRODUCTS, pay, scan, setupShop, t } from './helpers';

/** The figure in the tile under `label`. */
const tile = (page: import('@playwright/test').Page, label: string) =>
  page.locator('div', { has: page.getByText(label, { exact: true }) }).last().locator('.num').first();

/**
 * A line sold on another till carries no cost of its own, so the report takes the
 * product's. A product no longer on sale was not looked at, its cost read as
 * nothing, and the whole price was called profit.
 */
test('goods no longer on sale still cost what they cost in the profit', async ({ page }) => {
  await setupShop(page);
  await scan(page, [PRODUCTS[1].barcode]);
  await pay(page);

  await page.evaluate(
    (name) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('suq');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const database = open.result;
          const change = database.transaction(['products', 'sale_items'], 'readwrite');
          const edit = (table: string, apply: (row: Record<string, unknown>) => void) => {
            const store = change.objectStore(table);
            store.getAll().onsuccess = (event) => {
              for (const row of (event.target as IDBRequest<Record<string, unknown>[]>).result) {
                apply(row);
                store.put(row);
              }
            };
          };
          edit('products', (row) => {
            if (row.name === name) row.is_active = false;
          });
          edit('sale_items', (row) => {
            row.cost_snapshot = null;
          });
          change.oncomplete = () => {
            database.close();
            resolve();
          };
          change.onerror = () => reject(change.error);
        };
      }),
    PRODUCTS[1].name,
  );

  await page.goto('/reports');
  await expect(tile(page, t.reports.netSales)).toHaveText('10.00');
  await expect(tile(page, t.reports.grossProfit)).toHaveText('5.00');
});

/** The same day must not be three sales on the owner's phone and two on the till. */
test('the owner page does not count a voided sale', async ({ context, page }) => {
  const server = new FakeSupabase(E2E_SUPABASE_URL);
  await server.install(context);
  await setupShop(page);
  await scan(page, [PRODUCTS[0].barcode]);
  await pay(page);
  await scan(page, [PRODUCTS[1].barcode]);
  await pay(page);

  await page.getByRole('link', { name: new RegExp(t.sell.completed) }).click();
  await page.getByRole('button', { name: t.sales.void }).click();
  await page.locator('#void-reason').fill('ስህተት');
  await page.getByRole('button', { name: t.sales.void }).click();
  await expect(page.getByText(t.sales.voidedAs)).toBeVisible();
  await expect.poll(() => server.rows('sales').length, { timeout: 30_000 }).toBe(3);

  await page.goto('/owner');
  await expect(page.getByText(`1 · ${t.reports.transactions}`)).toBeVisible();
  await expect(page.getByText('25.00').first()).toBeVisible();
});
