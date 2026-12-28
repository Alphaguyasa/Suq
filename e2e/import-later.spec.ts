import { expect, test } from '@playwright/test';
import { CASHIER, PRODUCTS, readLocal, setupShop, t, waitForServiceWorker } from './helpers';

const HELPER = { name: 'ሰላም', pin: '5678' };
const [water] = PRODUCTS;

/** The first row is on the till already, at another price and with other stock. */
const CSV = [
  'name,name_am,barcode,unit,cost_price,sell_price,reorder_level,opening_qty',
  `${water.name},${water.name_am},${water.barcode},pcs,1,1,0,500`,
  'Soap,ሳሙና,6001234560001,pcs,10,15,2,8',
  'Oil,ዘይት,6001234560002,l,x,120,1,4',
].join('\n');

const file = { name: 'more.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV, 'utf8') };

type Movement = { product_id: string; qty_delta: number; type: string };
type Row = { id: string; barcode: string | null; sell_price: number };

test('products can be imported on a till that is selling, offline, without touching what is there', async ({ page, context }) => {
  await setupShop(page);
  await waitForServiceWorker(page);
  await context.setOffline(true);

  await page.getByRole('link', { name: t.nav.products }).first().click();
  await page.getByRole('link', { name: t.products.import }).click();
  await expect(page.getByRole('heading', { name: t.products.import })).toBeVisible();
  // The owner is unlocked, so nobody is asked.
  await expect(page.locator('#import-owner-pin')).toHaveCount(0);

  const before = await readLocal<Movement>(page, 'stock_movements');
  await page.locator('#import-file').setInputFiles(file);

  const summary = page.getByTestId('import-summary');
  await expect(summary).toContainText(t.setup.imported(1));
  await expect(summary).toContainText(t.setup.importSkipped(1));
  await expect(page.getByText(t.setup.csvErrors.badPrice(4, 'cost_price', 'x'))).toBeVisible();

  const products = await readLocal<Row>(page, 'products');
  expect(products).toHaveLength(PRODUCTS.length + 1);
  expect(products.find((product) => product.barcode === water.barcode)?.sell_price).toBe(water.price);

  const added = (await readLocal<Movement>(page, 'stock_movements')).slice(before.length);
  const soap = products.find((product) => product.barcode === '6001234560001');
  const movements = await readLocal<Movement>(page, 'stock_movements');
  expect(added).toHaveLength(1);
  expect(movements.filter((m) => m.product_id === soap?.id).map((m) => m.qty_delta)).toEqual([8]);
});

test('a cashier needs the owner PIN, and a wrong one changes nothing', async ({ page }) => {
  await setupShop(page);
  await page.getByRole('link', { name: t.nav.settings }).first().click();
  await page.locator('#cashier-name').fill(HELPER.name);
  await page.locator('#cashier-pin').fill(HELPER.pin);
  await page.getByRole('button', { name: t.settings.addCashier }).click();
  await expect(page.getByText(HELPER.name, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: t.lock.lockNow }).first().click();
  await page.getByRole('button', { name: HELPER.name }).click();
  for (const digit of HELPER.pin) await page.getByRole('button', { name: digit, exact: true }).click();

  await page.getByRole('link', { name: t.nav.products }).first().click();
  await page.getByRole('link', { name: t.products.import }).click();
  const pin = page.locator('#import-owner-pin');

  await pin.fill(HELPER.pin);
  await page.locator('#import-file').setInputFiles(file);
  await expect(page.getByText(t.lock.wrongOwnerPin)).toBeVisible();
  expect(await readLocal(page, 'products')).toHaveLength(PRODUCTS.length);

  await pin.fill(CASHIER.pin);
  await page.locator('#import-file').setInputFiles(file);
  await expect(page.getByTestId('import-summary')).toContainText(t.setup.imported(1));
});
