import { beforeEach, describe, expect, it } from 'vitest';
import { addCashier, db, ensureDevice, needsSetup, productsRepo, setLastPullAt, updateSettings } from '@/lib/db';
import { DEVICE_META_ID } from './device';

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await ensureDevice();
});

const addProduct = () =>
  productsRepo.upsert({ name: 'Bread', name_am: 'ዳቦ', unit: 'pcs', cost_price: 500, sell_price: 1000, reorder_level: 0 });

describe('needsSetup', () => {
  it('sends a fresh device to setup from the pages of the till', async () => {
    for (const path of ['/', '/products', '/sales', '/reports', '/settings']) {
      expect(await needsSetup(path), path).toBe(true);
    }
  });

  it("leaves the owner's phone on the owner's page and on signing in", async () => {
    for (const path of ['/owner', '/signin', '/setup', '/offline']) {
      expect(await needsSetup(path), path).toBe(false);
    }
  });

  it('never interrupts a device with a cashier or with products of its own', async () => {
    await addProduct();
    expect(await needsSetup('/')).toBe(false);
    await db.products.clear();
    await addCashier('Abebe', '1234');
    expect(await needsSetup('/')).toBe(false);
  });

  it('goes on with a setup that was interrupted, but not once the till has sold', async () => {
    await updateSettings({ shop_name_am: 'የኔ ሱቅ' });
    expect(await needsSetup('/')).toBe(true);

    await db.device_meta.update(DEVICE_META_ID, { receipt_counter: 1 });
    expect(await needsSetup('/')).toBe(false);
  });

  it("does not take the shop's pulled products for a till that was set up", async () => {
    await addProduct();
    await setLastPullAt('2027-01-02T08:00:00.000Z');
    expect(await needsSetup('/')).toBe(true);

    await db.device_meta.update(DEVICE_META_ID, { receipt_counter: 1 });
    expect(await needsSetup('/')).toBe(false);
  });
});
