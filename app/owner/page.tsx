'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import type { Sale } from '@/lib/db';
import { formatDateTime, formatETB } from '@/lib/format';
import { useVisiblePolling } from '@/lib/hooks/useVisiblePolling';
import { useT } from '@/lib/i18n';
import { effectiveSales, voidedSaleIds } from '@/lib/reports/compute';
import { currentUser } from '@/lib/supabase/auth';
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase/client';
import { SyncErrorMessage } from '@/components/ui/SyncErrorMessage';

/**
 * The owner's read-only view, and the last beat of DEMO_SCRIPT.md: "this is
 * what you see from home".
 *
 * Unlike every other screen, this one reads the CLOUD rather than Dexie —
 * that is the whole point. It is what the owner sees on their phone while the
 * tablet is behind the counter, so it must show what actually arrived, not
 * what this device happens to hold.
 */
export default function OwnerPage() {
  const t = useT();
  const [sales, setSales] = useState<Sale[] | null>(null);
  const [error, setError] = useState<string>();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    if (!isSupabaseConfigured()) return;

    let user;
    try {
      user = await currentUser();
    } catch (cause) {
      // No network: what is on the screen stays, with the reason above it.
      setError(cause instanceof Error ? cause.message : String(cause));
      return;
    }
    setSignedIn(user !== null);
    if (!user) return;

    const since = new Date();
    since.setHours(0, 0, 0, 0);

    const { data, error: queryError } = await getSupabase()
      .from('sales')
      .select('*')
      .gte('created_at', since.toISOString())
      .order('created_at', { ascending: false });

    if (queryError) {
      setError(queryError.message);
      return;
    }

    setError(undefined);
    setSales((data ?? []) as Sale[]);
  }, []);

  // The owner leaves this open on a phone; refresh without a reload, but not
  // while the phone is locked or the tab is in the background.
  useVisiblePolling(() => void load(), 15_000);

  if (!isSupabaseConfigured()) {
    return <p className="ethiopic text-sm text-muted">{t.syncSheet.notConfigured}</p>;
  }

  if (signedIn === false) {
    return (
      <div className="flex flex-col items-start gap-4">
        <h1 className="ethiopic text-2xl font-semibold">{t.owner.title}</h1>
        <Link
          href="/signin"
          className="ethiopic flex min-h-touch items-center rounded-lg border border-ink bg-ink px-4 text-sm font-medium text-paper"
        >
          {t.auth.signIn}
        </Link>
      </div>
    );
  }

  const net = (sales ?? []).reduce((sum, sale) => sum + sale.total, 0);
  // Counted as in the till's own report: a voided sale is not a sale.
  const real = effectiveSales(sales ?? [], voidedSaleIds(sales ?? []));

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="ethiopic text-2xl font-semibold">{t.owner.title}</h1>
        <p className="ethiopic text-sm text-muted">{t.owner.today}</p>
      </header>

      <div className="flex flex-col gap-1 border-y border-rule py-4">
        <span className="ethiopic text-xs text-muted">{t.reports.netSales}</span>
        <span className="num text-5xl leading-none font-semibold">
          {/* Not 0.00 before the first answer: that reads as a day without sales. */}
          {sales === null ? '–' : formatETB(net)}
        </span>
        <span className="num pt-1 text-xs text-muted">
          {sales === null ? '–' : real.length} · {t.reports.transactions}
        </span>
      </div>

      {error ? <SyncErrorMessage raw={error} testId="owner-error" /> : null}

      {sales === null ? null : sales.length === 0 ? (
        <p className="ethiopic py-8 text-center text-sm text-muted">{t.owner.noSalesYet}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-rule">
          {sales.map((sale) => (
            <li key={sale.id} className="flex items-center justify-between gap-3 py-3">
              <span className="flex flex-col leading-tight">
                <span className="num text-sm font-medium">{sale.receipt_no}</span>
                <span className="num text-xs text-muted">
                  {formatDateTime(sale.created_at).slice(11)} · {sale.cashier_name}
                </span>
              </span>
              <span
                className={`num text-base font-semibold ${
                  sale.voids_sale_id ? 'text-muted line-through' : ''
                }`}
              >
                {formatETB(sale.total)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
