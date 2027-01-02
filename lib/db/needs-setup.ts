import { anyCashiers } from './cashiers';
import { DEVICE_META_ID } from './device';
import { db } from './schema';
import { getSettings } from './settings';

/**
 * Pages that make sense on a device that is not a till: signing in, and the
 * owner's view of the shop. Sending them to the till's first-run setup meant an
 * owner could only look at the shop from a phone that pretended to be a till.
 */
const WITHOUT_A_TILL = ['/setup', '/signin', '/owner', '/offline'];

/**
 * Whether this device has still to go through the till's first-run setup: no
 * shop name, no cashier, and nothing of its own in it, so a device that was
 * seeded for a demo or is in the middle of trading is never interrupted.
 *
 * Once the device has pulled, products and sales say nothing about it any more:
 * they are the shop's. What it sold itself shows in its receipt counter.
 */
export async function needsSetup(pathname: string): Promise<boolean> {
  if (WITHOUT_A_TILL.includes(pathname)) return false;

  const settings = await getSettings();
  if (settings.shop_name || settings.shop_name_am) return false;
  if (await anyCashiers()) return false;

  const device = await db.device_meta.get(DEVICE_META_ID);
  if (device?.receipt_counter) return false;
  if (device?.last_pull_at) return true;
  return (await db.sales.count()) === 0 && (await db.products.count()) === 0;
}
