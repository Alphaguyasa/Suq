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
 * Whether this device has still to go through the till's first-run setup, or to
 * finish it. A till with a cashier is set up, and one that has sold anything is
 * in the middle of trading and is never interrupted.
 *
 * A shop name alone is a setup somebody was called away from: step 1 saves it,
 * and the till then opened with no owner PIN and with the receipt code every
 * such till gets, "A1". Products and sales say nothing once the device has
 * pulled, they are the shop's. Before that they are a demo's.
 */
export async function needsSetup(pathname: string): Promise<boolean> {
  if (WITHOUT_A_TILL.includes(pathname)) return false;

  if (await anyCashiers()) return false;
  const device = await db.device_meta.get(DEVICE_META_ID);
  if (device?.receipt_counter) return false;

  const settings = await getSettings();
  if (device?.last_pull_at || settings.shop_name || settings.shop_name_am) return true;
  return (await db.sales.count()) === 0 && (await db.products.count()) === 0;
}
