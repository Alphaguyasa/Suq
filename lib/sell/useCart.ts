'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { Product } from '@/lib/db';
import { isUnreadETB, parseTypedETB } from '@/lib/format';
import { EMPTY_CART, getCart, subscribeToCart, updateCart } from './cart-store';
import type { CartItem, DiscountMode } from './cart-store';

export type { CartItem, DiscountMode } from './cart-store';

export interface CartTotals {
  subtotal: number;
  discount: number;
  total: number;
}

/**
 * Pure, so the money path can be tested without rendering anything.
 *
 * A malformed discount is treated as zero rather than throwing: the cashier is
 * mid-keystroke, and "-" must not take the total down with it. The field is
 * marked (isDiscountUnread), so a discount that is not given is not a surprise.
 * The discount is always clamped to the subtotal — the repository would reject
 * an over-large one anyway, but the total should never render as negative.
 */
export function computeTotals(
  items: CartItem[],
  discountMode: DiscountMode,
  discountInput: string,
): CartTotals {
  const subtotal = items.reduce((sum, item) => sum + Math.round(item.unit_price * item.qty), 0);

  let discount = 0;
  const raw = discountInput.trim();

  if (raw !== '') {
    if (discountMode === 'amount') {
      discount = parseTypedETB(raw) ?? 0;
    } else {
      const percent = Number(raw);
      if (Number.isFinite(percent) && percent > 0) {
        discount = Math.round((subtotal * Math.min(percent, 100)) / 100);
      }
    }
  }

  discount = Math.max(0, Math.min(discount, subtotal));

  return { subtotal, discount, total: subtotal - discount };
}

/** A discount was typed and none is given, because it cannot be read. */
export function isDiscountUnread(mode: DiscountMode, input: string): boolean {
  if (mode === 'amount') return isUnreadETB(input);
  return input.trim() !== '' && !(Number(input) >= 0);
}

/**
 * Applies a change to the lines. Taking the last one off ends that sale, so its
 * discount goes with it and is not given to the next customer.
 */
function setItems(change: (items: CartItem[]) => CartItem[]): void {
  updateCart((cart) => {
    const items = change(cart.items);
    const ended = items.length === 0 && cart.items.length > 0;
    return { ...cart, items, discountInput: ended ? '' : cart.discountInput };
  });
}

export function useCart() {
  // The server renders an empty cart; a kept one follows right after hydration.
  const { items, discountMode, discountInput } = useSyncExternalStore(
    subscribeToCart,
    getCart,
    () => EMPTY_CART,
  );

  const setDiscountMode = useCallback((mode: DiscountMode) => {
    updateCart((cart) => ({ ...cart, discountMode: mode }));
  }, []);

  const setDiscountInput = useCallback((input: string) => {
    updateCart((cart) => ({ ...cart, discountInput: input }));
  }, []);

  /** Same product twice becomes one line with a bigger qty — and so one movement. */
  const add = useCallback((product: Product, qty = 1) => {
    setItems((current) => {
      const index = current.findIndex((item) => item.product_id === product.id);

      if (index >= 0) {
        const next = [...current];
        const existing = next[index] as CartItem;
        next[index] = { ...existing, qty: existing.qty + qty };
        return next;
      }

      return [
        ...current,
        {
          product_id: product.id,
          name_am: product.name_am,
          name: product.name,
          unit: product.unit,
          unit_price: product.sell_price,
          qty,
        },
      ];
    });
  }, []);

  const setQty = useCallback((productId: string, qty: number) => {
    setItems((current) =>
      qty <= 0
        ? current.filter((item) => item.product_id !== productId)
        : current.map((item) => (item.product_id === productId ? { ...item, qty } : item)),
    );
  }, []);

  const remove = useCallback((productId: string) => {
    setItems((current) => current.filter((item) => item.product_id !== productId));
  }, []);

  const clear = useCallback(() => {
    updateCart((cart) => ({ ...cart, items: [], discountInput: '' }));
  }, []);

  const totals = useMemo<CartTotals>(
    () => computeTotals(items, discountMode, discountInput),
    [items, discountMode, discountInput],
  );

  return {
    items,
    add,
    setQty,
    remove,
    clear,
    totals,
    discountMode,
    setDiscountMode,
    discountInput,
    setDiscountInput,
    discountUnread: isDiscountUnread(discountMode, discountInput),
  };
}
