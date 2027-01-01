import type { Unit } from '@/lib/db';

/**
 * The sale being rung up, kept for as long as the app is open.
 *
 * It used to live inside the sale screen. Opening another page to check a price,
 * the PIN lock after five idle minutes, or any tap on a link while offline (a
 * full page load, see lib/lock/lock.ts) took that screen away, and ten scanned
 * items with it.
 *
 * In memory first, and in sessionStorage so a full load brings it back. Not in
 * IndexedDB: a cart is not a record of anything until it is paid, and it should
 * be gone when the app is closed.
 */

export interface CartItem {
  product_id: string;
  name_am: string;
  name: string;
  unit: Unit;
  /** integer cents, snapshotted when the line was added */
  unit_price: number;
  qty: number;
}

export type DiscountMode = 'amount' | 'percent';

export interface Cart {
  items: CartItem[];
  discountMode: DiscountMode;
  discountInput: string;
}

export const CART_KEY = 'suq.cart';

export const EMPTY_CART: Cart = { items: [], discountMode: 'amount', discountInput: '' };

const UNITS: ReadonlySet<string> = new Set<Unit>(['pcs', 'kg', 'l', 'pack']);

function isItem(value: unknown): value is CartItem {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.product_id === 'string' &&
    typeof item.name_am === 'string' &&
    typeof item.name === 'string' &&
    typeof item.unit === 'string' &&
    UNITS.has(item.unit) &&
    Number.isSafeInteger(item.unit_price) &&
    (item.unit_price as number) >= 0 &&
    Number.isFinite(item.qty) &&
    (item.qty as number) > 0
  );
}

/** What was kept, or an empty cart when any of it is not what this app writes. */
function readKept(): Cart {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(CART_KEY) ?? 'null');
    if (typeof kept !== 'object' || kept === null) return EMPTY_CART;
    const { items, discountMode, discountInput } = kept as Record<string, unknown>;
    if (
      !Array.isArray(items) ||
      !items.every(isItem) ||
      (discountMode !== 'amount' && discountMode !== 'percent') ||
      typeof discountInput !== 'string'
    ) {
      return EMPTY_CART;
    }
    return { items, discountMode, discountInput };
  } catch {
    // Storage blocked or garbage: start empty, as before.
    return EMPTY_CART;
  }
}

/** Null until first read, so importing this on the server touches no storage. */
let cart: Cart | null = null;
const listeners = new Set<() => void>();

export function getCart(): Cart {
  cart ??= readKept();
  return cart;
}

export function updateCart(change: (current: Cart) => Cart): void {
  cart = change(getCart());
  try {
    if (cart.items.length === 0 && cart.discountInput === '') sessionStorage.removeItem(CART_KEY);
    else sessionStorage.setItem(CART_KEY, JSON.stringify(cart));
  } catch {
    // Storage blocked: the cart still survives everything but a full page load.
  }
  for (const listener of listeners) listener();
}

export function subscribeToCart(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Resetting the device, or a test: what the cart points at is gone. */
export function forgetCart(): void {
  updateCart(() => EMPTY_CART);
}

/** Test seam: what a full page load does to the memory half. */
export function reloadCart(): void {
  cart = null;
}
