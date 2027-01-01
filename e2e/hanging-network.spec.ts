import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { PRODUCTS, coldLaunch, pay, scan, searchBox, setupShop, unlock, waitForServiceWorker } from './helpers';

/**
 * Wi-Fi that is connected while the internet behind it is gone. Requests do
 * not fail then, they hang, which the browser's offline mode cannot imitate.
 * A small proxy in front of the real server does: from `hanging` on, it takes
 * every request and never answers.
 */
let proxy: http.Server;
let origin = '';
let hanging = false;

test.beforeEach(async ({ baseURL }) => {
  hanging = false;
  const { port } = new URL(baseURL ?? '');
  proxy = http.createServer((req, res) => {
    if (hanging) return;
    const ask = http.request(
      { port, path: req.url, method: req.method, headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    ask.on('error', () => res.destroy());
    req.pipe(ask);
  });
  await new Promise<void>((ready) => proxy.listen(0, ready));
  origin = `http://localhost:${(proxy.address() as AddressInfo).port}`;
});

test.afterEach(() => {
  proxy.closeAllConnections();
  proxy.close();
});

test.describe('on a connection that hangs', () => {
  test('the till opens, sells and moves between pages', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: origin, serviceWorkers: 'allow' });
    const page = await context.newPage();
    await setupShop(page);
    await waitForServiceWorker(page);
    hanging = true;

    // The saved sale screen must not wait for the server at all.
    const launched = Date.now();
    await coldLaunch(page);
    await unlock(page);
    await expect(searchBox(page)).toBeVisible();
    expect(Date.now() - launched).toBeLessThan(8_000);

    await scan(page, [PRODUCTS[0].barcode]);
    await pay(page);

    // A tap asks the server for the next page's data first, and gives up in time.
    for (const [from, to] of [
      ['/', '/products'],
      ['/', '/reports'],
      ['/', '/settings'],
      ['/reports', '/sales'],
    ] as const) {
      await page.goto(from);
      await page.locator(`a[href="${to}"]`).first().click();
      await page.waitForURL(`**${to}`, { timeout: 8_000 });
    }

    await page.goto('/products');
    await page.locator('a[href^="/products/edit?id="]').first().click();
    await page.waitForURL('**/products/edit?id=*', { timeout: 8_000 });
    await expect(page.locator('form')).toBeVisible();

    // An address the device never saved says so instead of staying blank.
    await page.goto('/no-such-page', { timeout: 20_000 });
    await expect(page.locator('h1')).toBeVisible();
    await context.close();
  });
});
