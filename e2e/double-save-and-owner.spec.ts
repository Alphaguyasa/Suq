import { expect, test } from '@playwright/test';
import { E2E_SUPABASE_URL } from '../playwright.config';
import { FakeSupabase } from './fake-supabase';
import { CASHIER, PRODUCTS, pay, readLocal, scan, setupShop, t } from './helpers';

/** The barcode is looked up before anything is saved; a second tap came through in that gap. */
test('a double tap on Save adds a product and its opening stock once', async ({ page }) => {
  await setupShop(page);
  await page.goto('/products/new');
  await page.locator('#f-barcode').fill('6009999999990');
  await page.locator('#f-name-am').fill('ሻይ');
  await page.locator('#f-name').fill('Tea');
  await page.locator('#f-sell').fill('50');
  await page.locator('#f-opening').fill('7');

  await page.evaluate(() => {
    const form = document.querySelector('form')!;
    form.requestSubmit();
    form.requestSubmit();
  });
  await page.waitForURL((url) => url.pathname === '/products');

  const tea = (await readLocal<{ id: string; name: string }>(page, 'products')).filter((p) => p.name === 'Tea');
  expect(tea).toHaveLength(1);
  const opening = await readLocal<{ product_id: string }>(page, 'stock_movements');
  expect(opening.filter((movement) => movement.product_id === tea[0]!.id)).toHaveLength(1);
});

test('going back in setup corrects the owner instead of refusing or doubling them', async ({ page }) => {
  await page.goto('/');
  await page.waitForURL('**/setup');
  const next = () => page.getByRole('button', { name: t.setup.next }).click();
  await page.locator('#s-name-am').fill('የሙከራ ሱቅ');
  await next();
  await page.locator('#s-prefix').fill('A1');
  await next();
  await page.locator('#s-cashier').fill(CASHIER.name);
  await page.locator('#s-pin').fill('1111');
  await next();
  await expect(page.locator('#s-import')).toBeVisible();

  await page.getByRole('button', { name: t.setup.back }).click();
  await page.locator('#s-pin').fill(CASHIER.pin);
  await next();
  await expect(page.locator('#s-import')).toBeVisible();

  const cashiers = await readLocal<{ name: string; pin: string; role?: string }>(page, 'cashiers');
  expect(cashiers).toHaveLength(1);
  expect(cashiers[0]).toMatchObject({ name: CASHIER.name, pin: CASHIER.pin, role: 'owner' });
});

/** The owner leaves this page open on a phone; the phone loses the network all the time. */
test('the owner keeps the day on the screen when the network drops', async ({ context, page }) => {
  const server = new FakeSupabase(E2E_SUPABASE_URL);
  await server.install(context);
  await setupShop(page);
  await scan(page, [PRODUCTS[0].barcode]);
  const receipt = await pay(page);
  await expect.poll(() => server.rows('sales').length, { timeout: 30_000 }).toBe(1);

  await page.goto('/owner');
  await expect(page.getByText(receipt)).toBeVisible();

  server.offline = true;
  // Coming back to the page asks the server again at once.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByTestId('owner-error')).toBeVisible();
  await expect(page.getByText(receipt)).toBeVisible();
  await expect(page.getByRole('link', { name: t.auth.signIn })).toHaveCount(0);

  // The error above also proves the service worker did not answer for the server
  // from a copy: a sync fed old answers skips rows for good. And it keeps none.
  const kept = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
    }
    return urls;
  });
  expect(kept.length).toBeGreaterThan(0);
  expect(kept.filter((url) => url.startsWith(E2E_SUPABASE_URL))).toEqual([]);
});
