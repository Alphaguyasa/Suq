'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CameraScan } from '@/components/scan/CameraScan';
import { CartLines } from '@/components/sell/CartLines';
import { PaymentPanel } from '@/components/sell/PaymentPanel';
import { ProductTile } from '@/components/sell/ProductTile';
import { classifyWriteError, ensureDevice, productsRepo, salesRepo, stockRepo } from '@/lib/db';
import type { PaymentMethod, Product, WriteFailure } from '@/lib/db';
import { formatETB, parseTypedETB } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { saleHref } from '@/lib/routes';
import { sameBarcode } from '@/lib/scan/camera';
import { productMatcher } from '@/lib/search';
import { useCart } from '@/lib/sell/useCart';

/** Shorter than this and a search term could collide with a real barcode. */
const MIN_BARCODE_LENGTH = 6;

export default function SellPage() {
  const t = useT();
  const cart = useCart();
  const searchRef = useRef<HTMLInputElement>(null);

  const [term, setTerm] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [received, setReceived] = useState('');
  const [receipt, setReceipt] = useState<{ id: string; receipt_no: string }>();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<WriteFailure>();

  const products = useLiveQuery(() => productsRepo.list(), []);
  const onHand = useLiveQuery(() => stockRepo.cachedOnHandAll(), []);
  const recent = useLiveQuery(() => salesRepo.recentProductIds(), []);

  const productsById = useMemo(
    () => new Map((products ?? []).map((product) => [product.id, product])),
    [products],
  );

  /** A scanner types into whatever has focus, so focus discipline is the feature. */
  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);

  useEffect(() => {
    focusSearch();
  }, [focusSearch]);

  const addProduct = useCallback(
    (product: Product) => {
      cart.add(product);
      setTerm('');
      focusSearch();
    },
    [cart, focusSearch],
  );

  const tiles = useMemo(() => {
    if (!products) return [];

    if (term.trim()) return products.filter(productMatcher(term));

    // No search term: most recently sold float to the top.
    const rank = new Map((recent ?? []).map((id, index) => [id, index]));

    return [...products].sort(
      (a, b) =>
        (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
        a.name_am.localeCompare(b.name_am, 'am'),
    );
  }, [products, term, recent]);

  /**
   * The barcode lookup the latest keystroke started. A USB scanner types the
   * whole code in a few milliseconds and then presses Enter, usually before
   * IndexedDB has answered: Enter must wait for this lookup, not start a second
   * one, or the item lands in the cart twice.
   */
  const typedLookup = useRef<{ code: string; result: Promise<Product | undefined> } | null>(null);

  /** Exact barcode match adds straight to the cart. No confirmation step. */
  async function handleTermChange(value: string) {
    setTerm(value);

    const trimmed = value.trim();
    if (trimmed.length < MIN_BARCODE_LENGTH) {
      typedLookup.current = null;
      return;
    }

    const lookup = { code: trimmed, result: productsRepo.getByBarcode(trimmed) };
    typedLookup.current = lookup;

    const scanned = await lookup.result;
    // Typed on since: a shorter code that happens to be another product's
    // barcode is not what was scanned.
    if (scanned && typedLookup.current === lookup) addProduct(scanned);
  }

  async function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return;
    event.preventDefault();

    // The box itself, not `term`: this handler can run before React has
    // re-rendered with the last keystroke or with the cleared box.
    const trimmed = event.currentTarget.value.trim();
    if (!trimmed) return;

    const typed = typedLookup.current;
    if (typed && typed.code === trimmed) {
      // That lookup adds the product itself when it matches.
      if (await typed.result) return;
    } else {
      const scanned = await productsRepo.getByBarcode(trimmed);
      if (scanned) {
        addProduct(scanned);
        return;
      }
    }

    // One obvious match is not a decision worth making twice.
    if (tiles.length === 1 && tiles[0]) addProduct(tiles[0]);
  }

  /**
   * A code the camera read. The search box is not focused as it is after a USB
   * scan: on a phone that would raise the keyboard over the camera.
   */
  async function handleCameraCode(code: string): Promise<string> {
    for (const barcode of sameBarcode(code)) {
      const product = await productsRepo.getByBarcode(barcode);
      if (product) {
        cart.add(product);
        setTerm('');
        return t.scan.added(product.name_am);
      }
    }
    return t.scan.unknown(code);
  }

  /*
   * `busy` disables the button, but only from the next render. F4 held down, or
   * a second tap while a slow phone is still rendering, runs this again with the
   * same cart before that, and would ring the sale up twice.
   */
  const completing = useRef(false);

  const complete = useCallback(async () => {
    if (cart.items.length === 0 || completing.current) return;

    completing.current = true;
    setBusy(true);
    setSaveError(undefined);
    try {
      await ensureDevice();

      // One call. Sale, items and negative movements in a single transaction,
      // and nothing here awaits the network.
      const sale = await salesRepo.create(
        cart.items.map((item) => ({
          product_id: item.product_id,
          name_snapshot: item.name_am,
          unit_price: item.unit_price,
          qty: item.qty,
        })),
        {
          method,
          discount: cart.totals.discount,
          // Recorded so a reprint can still show the change given. Left empty, as for
          // exact cash, there is none: a zero here printed "Change -25.00".
          cash_received: method === 'cash' ? (parseTypedETB(received) ?? undefined) : undefined,
        },
      );

      setReceipt({ id: sale.id, receipt_no: sale.receipt_no });
      cart.clear();
      setReceived('');
      setTerm('');
      focusSearch();
    } catch (cause) {
      // The sale transaction is all-or-nothing, so nothing was half-written.
      // The cart is deliberately left as it was: the cashier frees space or
      // reopens the app and taps pay again, without re-scanning anything.
      console.error('[sell] sale not saved', cause);
      setReceipt(undefined);
      setSaveError(classifyWriteError(cause));
    } finally {
      completing.current = false;
      setBusy(false);
    }
  }, [cart, focusSearch, method, received]);

  /* Clearing the cart (Escape, or removing the last line) drops a stale error, and the
     money that customer handed over: it would print as the next customer's change. */
  useEffect(() => {
    if (cart.items.length > 0) return;
    setSaveError(undefined);
    setReceived('');
  }, [cart.items.length]);

  useEffect(() => {
    if (!receipt) return;
    const timer = setTimeout(() => setReceipt(undefined), 2500);
    return () => clearTimeout(timer);
  }, [receipt]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'F2') {
        event.preventDefault();
        focusSearch();
      } else if (event.key === 'F4') {
        event.preventDefault();
        // Held down, the key repeats; one press is one sale.
        if (!event.repeat) void complete();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        cart.clear();
        focusSearch();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cart, complete, focusSearch]);

  return (
    <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
      <section className="flex min-w-0 flex-col gap-3">
        <input
          ref={searchRef}
          type="text"
          value={term}
          onChange={(event) => void handleTermChange(event.target.value)}
          onKeyDown={(event) => void handleSearchKeyDown(event)}
          placeholder={t.sell.searchPlaceholder}
          aria-label={t.sell.searchPlaceholder}
          autoComplete="off"
          className="ethiopic min-h-touch w-full rounded-xl border border-rule bg-paper px-4 text-base placeholder:text-muted"
        />

        <CameraScan onCode={handleCameraCode} />

        {products === undefined ? null : tiles.length === 0 ? (
          <p className="ethiopic py-8 text-center text-sm text-muted">
            {products.length === 0 ? t.sell.noProducts : t.products.noResults}
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {tiles.map((product) => (
              <li key={product.id} className="flex">
                <ProductTile
                  product={product}
                  onHand={onHand?.get(product.id) ?? 0}
                  onAdd={() => addProduct(product)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <aside className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-20 lg:self-start">
        {/* The live region is always mounted so a screen reader announces the
            confirmation when it appears, not only when it already exists. */}
        <div role="status" aria-live="polite" className="empty:hidden">
          {receipt ? (
            <Link
              href={saleHref(receipt.id)}
              className="flex min-h-touch items-center justify-between gap-2 rounded-lg border border-birr/30 bg-birr/10 px-3 text-birr-ink"
            >
              <span className="ethiopic text-sm font-medium">{t.sell.completed}</span>
              <span className="num text-sm font-semibold">{receipt.receipt_no}</span>
            </Link>
          ) : null}
        </div>

        {/* A failed sale must never look like a completed one, or like nothing
            happened. Inverted ochre, like the blocked sync pill: loud, but red
            stays reserved for destructive actions (docs/RULES.md). */}
        <div role="alert" data-testid="sale-error" className="empty:hidden">
          {saveError ? (
            <div className="flex flex-col gap-2 rounded-lg border border-ochre-ink bg-ochre-ink px-3 py-2 text-paper">
              <p className="ethiopic text-sm font-semibold">{t.sell.saveFailed}</p>
              <p className="ethiopic text-sm">
                {saveError === 'quota'
                  ? t.sell.saveFailedQuota
                  : saveError === 'unavailable'
                    ? t.sell.saveFailedUnavailable
                    : t.sell.saveFailedUnknown}
              </p>
              <button
                type="button"
                onClick={() => void complete()}
                disabled={busy || cart.items.length === 0}
                className="ethiopic min-h-touch self-start rounded-lg border border-paper px-4 text-sm font-medium disabled:opacity-50"
              >
                {t.sell.retry}
              </button>
            </div>
          ) : null}
        </div>

        {cart.items.length === 0 ? (
          <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-rule px-4 py-10 text-center">
            <p className="ethiopic text-sm font-medium">{t.sell.cartEmpty}</p>
            <p className="ethiopic text-xs text-muted">{t.sell.cartEmptyHint}</p>
          </div>
        ) : (
          <CartLines
            items={cart.items}
            products={productsById}
            onHand={onHand ?? new Map()}
            onSetQty={cart.setQty}
            onRemove={cart.remove}
          />
        )}

        <div className="flex flex-col gap-2 border-t border-rule pt-3">
          <div className="flex items-center justify-between gap-3">
            <span className="ethiopic text-sm text-muted">{t.sell.subtotal}</span>
            <span className="num text-base">{formatETB(cart.totals.subtotal)}</span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="ethiopic text-sm text-muted">{t.sell.discount}</span>

            <div className="flex flex-wrap items-center gap-1">
              {(['amount', 'percent'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => cart.setDiscountMode(mode)}
                  aria-pressed={cart.discountMode === mode}
                  className={`ethiopic min-h-touch min-w-touch rounded-lg border px-3 text-sm font-medium ${
                    cart.discountMode === mode
                      ? 'border-ink bg-ink text-paper'
                      : 'border-rule text-muted'
                  }`}
                >
                  {mode === 'amount' ? t.sell.amount : t.sell.percent}
                </button>
              ))}
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={cart.discountInput}
                onChange={(event) => cart.setDiscountInput(event.target.value)}
                aria-label={t.sell.discount}
                placeholder="0"
                aria-invalid={cart.discountUnread || undefined}
                className="num min-h-touch w-24 rounded-lg border border-rule bg-paper px-3 text-right text-lg aria-invalid:border-2 aria-invalid:border-ochre"
              />
            </div>
          </div>

          {/* The largest thing on screen, readable from the customer's side. On a
              narrow phone a six-figure total takes a line of its own. */}
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2 border-t border-rule pt-3">
            <span className="ethiopic text-base font-medium">{t.sell.total}</span>
            <span className="num ml-auto text-5xl leading-none font-semibold">
              {formatETB(cart.totals.total)}
            </span>
          </div>
        </div>

        <PaymentPanel
          method={method}
          onMethod={setMethod}
          total={cart.totals.total}
          received={received}
          onReceived={setReceived}
          onPay={() => void complete()}
          disabled={busy || cart.items.length === 0}
        />

        {cart.items.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              cart.clear();
              focusSearch();
            }}
            className="ethiopic min-h-touch rounded-lg border border-rule text-sm text-muted"
          >
            {t.sell.clear}
          </button>
        ) : null}
      </aside>
    </div>
  );
}
