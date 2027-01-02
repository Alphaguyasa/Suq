import { expect, test } from '@playwright/test';
import { E2E_SUPABASE_URL } from '../playwright.config';
import { FakeSupabase } from './fake-supabase';
import { t } from './helpers';

/** The owner's own phone: never set up as a till, and it should not have to be. */
test('the owner sees the shop from a phone that is not a till', async ({ context, page }) => {
  const server = new FakeSupabase(E2E_SUPABASE_URL);
  await server.install(context);

  await page.goto('/owner');
  await expect(page.getByText(t.owner.noSalesYet)).toBeVisible();
  await expect(page).toHaveURL(/\/owner$/);

  // The till's own pages still ask for the setup first.
  await page.goto('/');
  await page.waitForURL('**/setup');
});

test('a setup that was interrupted goes on, with what was entered', async ({ page }) => {
  await page.goto('/setup');
  await page.locator('#s-name-am').fill('የኔ ሱቅ');
  await page.getByRole('button', { name: t.setup.next }).click();
  await expect(page.locator('#s-prefix')).toBeVisible();

  // The app is closed here, before there is an owner PIN or a receipt code.
  await page.goto('/');
  await page.waitForURL('**/setup');
  await expect(page.locator('#s-name-am')).toHaveValue('የኔ ሱቅ');
});

test('a phone that is not signed in can sign in, and keeps what was typed early', async ({ page }) => {
  let arrive = () => undefined as void;
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    await arrived;
    await route.continue();
  });

  await page.goto('/signin', { waitUntil: 'commit' });
  const email = page.locator('#email');
  await email.fill('owner@example.com');
  arrive();

  await page.waitForFunction(() =>
    Object.keys(document.querySelector('#email') ?? {}).some((key) => key.startsWith('__reactProps')),
  );

  // The next keystroke used to wipe it.
  await page.locator('#password').fill('secret');
  await expect(page.locator('#password')).toHaveValue('secret');
  await expect(email).toHaveValue('owner@example.com');
  await expect(page).toHaveURL(/\/signin$/);
});
