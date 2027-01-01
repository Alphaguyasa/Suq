import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeProduct } from '@/lib/sync/sync-test-helpers';
import { CART_KEY, forgetCart, reloadCart } from './cart-store';
import { useCart } from './useCart';

const water = makeProduct({ name: 'Ambo', sell_price: 3500 });

/** The sale screen opening, as it does after the lock or a visit to another page. */
const openSaleScreen = () => renderHook(() => useCart());

beforeEach(() => {
  forgetCart();
  sessionStorage.clear();
});

describe('a sale being rung up', () => {
  it('is still there after the sale screen was left and opened again', () => {
    const first = openSaleScreen();
    act(() => first.result.current.add(water, 2));
    act(() => first.result.current.setDiscountInput('5'));
    first.unmount();

    const { items, totals } = openSaleScreen().result.current;
    expect(items).toMatchObject([{ product_id: water.id, qty: 2, unit_price: 3500 }]);
    expect(totals).toEqual({ subtotal: 7000, discount: 500, total: 6500 });
  });

  it('survives a full page load, which is what a link is while offline', () => {
    const first = openSaleScreen();
    act(() => first.result.current.add(water));
    first.unmount();
    reloadCart();

    expect(openSaleScreen().result.current.items).toHaveLength(1);
  });

  it('leaves nothing behind once it is paid or cleared', () => {
    const { result } = openSaleScreen();
    act(() => result.current.add(water));
    act(() => result.current.clear());

    expect(sessionStorage.getItem(CART_KEY)).toBeNull();
    reloadCart();
    expect(openSaleScreen().result.current.items).toEqual([]);
  });

  it('ignores anything it did not write: money is integer cents', () => {
    for (const kept of ['{', '{"items":"x"}', JSON.stringify({ items: [{ product_id: 'a', unit_price: 1.5, qty: 1 }], discountMode: 'amount', discountInput: '' })]) {
      sessionStorage.setItem(CART_KEY, kept);
      reloadCart();
      expect(openSaleScreen().result.current.items, kept).toEqual([]);
    }
  });
});
