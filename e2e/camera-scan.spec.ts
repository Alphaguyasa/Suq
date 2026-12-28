import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { PRODUCTS, pay, readLocal, searchBox, setupShop, t } from './helpers';

/**
 * Desktop Chromium has no barcode reader, which is itself a case to test: no
 * button. For the rest, the browser's fake camera runs for real and only the
 * reader is replaced; `window.__inView` is what it currently "sees".
 */
test.use({
  permissions: ['camera'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

async function withReader(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const scope = window as unknown as { __inView: string[]; BarcodeDetector: unknown };
    scope.__inView = [];
    scope.BarcodeDetector = class {
      static async getSupportedFormats() {
        return ['ean_13', 'ean_8', 'qr_code'];
      }
      async detect(video: HTMLVideoElement) {
        if (video.readyState < 2) throw new Error('no frame yet');
        return scope.__inView.map((rawValue) => ({ rawValue }));
      }
    };
  });
}

const show = (page: Page, ...codes: string[]) =>
  page.evaluate((seen) => {
    (window as unknown as { __inView: string[] }).__inView = seen;
  }, codes);

const cameraIsOn = (page: Page) =>
  page.evaluate(() => {
    const stream = document.querySelector('video')?.srcObject as MediaStream | null | undefined;
    return stream?.getTracks().some((track) => track.readyState === 'live') ?? false;
  });

test('without a barcode reader there is no camera button', async ({ page }) => {
  await setupShop(page);
  await expect(page.getByRole('button', { name: t.scan.open })).toHaveCount(0);
});

test('a tin held in front of the camera is sold once, and again after it leaves the view', async ({ page }) => {
  await withReader(page);
  await setupShop(page);
  const [water, bread] = PRODUCTS;
  const status = page.getByTestId('scan-status');

  await page.getByRole('button', { name: t.scan.open }).click();
  await expect.poll(() => cameraIsOn(page)).toBe(true);

  await show(page, water.barcode);
  await expect(status).toHaveText(t.scan.added(water.name_am));
  // Many frames of the same tin.
  await page.waitForTimeout(1500);

  await show(page, bread.barcode);
  await expect(status).toHaveText(t.scan.added(bread.name_am));
  await page.waitForTimeout(1500);

  await show(page, water.barcode);
  await expect(status).toHaveText(t.scan.added(water.name_am));

  // The keyboard would cover the camera on a phone.
  await expect(searchBox(page)).not.toBeFocused();

  await show(page, '9999999999994');
  await expect(status).toHaveText(t.scan.unknown('9999999999994'));

  await page.getByRole('button', { name: t.scan.close }).click();
  await expect(page.locator('video')).toHaveCount(0);

  await pay(page);
  const lines = await readLocal<{ name_snapshot: string; qty: number }>(page, 'sale_items');
  expect(Object.fromEntries(lines.map((line) => [line.name_snapshot, line.qty]))).toEqual({
    [water.name_am]: 2,
    [bread.name_am]: 1,
  });
});

test('the product form takes one code and turns the camera off', async ({ page }) => {
  await withReader(page);
  await setupShop(page);
  await page.getByRole('link', { name: t.nav.products }).first().click();
  await page.getByRole('link', { name: t.products.add }).first().click();

  // Kept, so it can be asked whether it was stopped after the video is gone.
  await page.evaluate(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await open(constraints);
      (window as unknown as { __stream: MediaStream }).__stream = stream;
      return stream;
    };
  });
  await page.getByRole('button', { name: t.scan.open }).click();
  await show(page, '6009999999999');

  await expect(page.locator('#f-barcode')).toHaveValue('6009999999999');
  await expect(page.locator('video')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      (window as unknown as { __stream: MediaStream }).__stream.getTracks().map((track) => track.readyState),
    ),
  ).toEqual(['ended']);
});

test('a refused camera says so and leaves typing as it was', async ({ page }) => {
  await withReader(page);
  await setupShop(page);
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('no', 'NotAllowedError');
    };
  });

  await page.getByRole('button', { name: t.scan.open }).click();
  await expect(page.getByText(t.scan.denied)).toBeVisible();

  await searchBox(page).fill(PRODUCTS[0].barcode);
  await expect(searchBox(page)).toHaveValue('');
});
