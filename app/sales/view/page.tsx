'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Receipt } from '@/components/Receipt';
import { ShareReceiptButton } from '@/components/ShareReceiptButton';
import { Button } from '@/components/ui/Button';
import { Field, TextInput } from '@/components/ui/Field';
import { useOwnerApproval } from '@/components/ui/OwnerApproval';
import { SaveError } from '@/components/ui/SaveError';
import { classifyWriteError, getSettings, salesRepo } from '@/lib/db';
import type { WriteFailure } from '@/lib/db';
import { useBilingual, useT } from '@/lib/i18n';
import { saleHref } from '@/lib/routes';
import { receiptText } from '@/lib/sales/receipt-text';

/**
 * A static shell: the id comes from the query string so the service worker can
 * precache this page and open any receipt offline (lib/routes.ts).
 * useSearchParams needs a Suspense boundary to prerender.
 */
export default function SaleDetailPage() {
  return (
    <Suspense fallback={null}>
      <SaleDetailFromQuery />
    </Suspense>
  );
}

function SaleDetailFromQuery() {
  const id = useSearchParams().get('id') ?? '';
  // Keyed so a form half-filled for one id never carries over to the next.
  return <SaleDetail key={id} id={id} />;
}

function SaleDetail({ id }: { id: string }) {
  const t = useT();

  const detail = useLiveQuery(async () => (await salesRepo.getById(id)) ?? null, [id]);
  const settings = useLiveQuery(() => getSettings(), []);
  const original = useLiveQuery(async () => {
    const current = await salesRepo.getById(id);
    if (!current?.sale.voids_sale_id) return null;
    return (await salesRepo.getById(current.sale.voids_sale_id))?.sale ?? null;
  }, [id]);

  if (detail === undefined || settings === undefined) return null;

  if (detail === null) {
    return <p className="ethiopic text-sm text-muted">{t.sales.noResults}</p>;
  }

  const { sale, items, voidedBy } = detail;
  const isVoidRow = sale.voids_sale_id !== null;
  const canVoid = !isVoidRow && voidedBy === null;

  return (
    <div className="flex flex-col gap-5">
      <header data-print-hide="" className="flex items-center justify-between gap-3">
        <Link href="/sales" className="ethiopic flex min-h-touch min-w-touch items-center text-sm text-muted">
          {t.sales.title}
        </Link>
        <span className="num text-sm font-semibold">{sale.receipt_no}</span>
      </header>

      {voidedBy ? (
        <p
          data-print-hide=""
          className="flex items-center justify-between gap-2 rounded-lg border border-ochre/40 bg-ochre/10 px-3 py-2"
        >
          <span className="ethiopic text-sm font-medium text-ochre-ink">{t.sales.voidedAs}</span>
          <Link
            href={saleHref(voidedBy.id)}
            className="num flex min-h-touch min-w-touch items-center justify-end text-sm font-semibold text-ochre-ink"
          >
            {voidedBy.receipt_no}
          </Link>
        </p>
      ) : null}

      <Receipt
        sale={sale}
        items={items}
        settings={settings}
        voidedBy={voidedBy}
        original={original ?? null}
      />

      <div data-print-hide="" className="flex flex-wrap gap-3">
        <Button type="button" variant="primary" onClick={() => window.print()}>
          <span className="ethiopic">{t.sales.print}</span>
        </Button>

        <ShareReceiptButton
          title={sale.receipt_no}
          text={receiptText({ sale, items, settings, t, voidedBy, original })}
        />

        {canVoid ? <VoidControl saleId={sale.id} /> : null}
      </div>
    </div>
  );
}

/**
 * Voiding is destructive-sounding but appends rather than deletes, so the
 * explanation says so plainly. The reason is required: when the owner asks
 * who voided this and why, the answer should be a row, not a shrug.
 */
function VoidControl({ saleId }: { saleId: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);

  // The form is its own component, so that closing it forgets what was typed: the
  // owner's PIN was still in it after Cancel, and the cashier could void alone.
  if (open) return <VoidForm saleId={saleId} onClose={() => setOpen(false)} />;

  return (
    <Button type="button" variant="danger" onClick={() => setOpen(true)}>
      <span className="ethiopic">{t.sales.void}</span>
    </Button>
  );
}

function VoidForm({ saleId, onClose }: { saleId: string; onClose: () => void }) {
  const { t, other } = useBilingual();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<WriteFailure>();
  const owner = useOwnerApproval('void-owner-pin');

  async function handleVoid() {
    if (!reason.trim()) {
      setError(t.sales.voidReasonRequired);
      return;
    }

    setError(undefined);
    setSaveError(undefined);
    setBusy(true);
    try {
      // A void puts money back in the customer's hand, so a cashier needs the
      // owner's PIN for it (ROADMAP item 32). Checked before anything is written.
      if (!(await owner.approve())) return;
      await salesRepo.voidSale(saleId, reason.trim());
      onClose();
    } catch (cause) {
      // The void is one transaction: either the void row, its lines and the
      // stock coming back were all written, or none of them were.
      console.error('[sales] void not saved', cause);
      setSaveError(classifyWriteError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex w-full flex-col gap-3 rounded-xl border border-rule p-4">
      <p className="ethiopic text-xs text-muted">{t.sales.voidExplain}</p>

      <Field
        htmlFor="void-reason"
        label={t.sales.voidReason}
        sublabel={other.sales.voidReason}
        error={error}
      >
        <TextInput
          id="void-reason"
          autoFocus
          value={reason}
          invalid={Boolean(error)}
          onChange={(event) => setReason(event.target.value)}
          className="ethiopic"
        />
      </Field>

      {owner.field}

      <SaveError failure={saveError} testId="void-error" />

      <div className="flex gap-3">
        <Button type="button" variant="danger" disabled={busy} onClick={() => void handleVoid()}>
          <span className="ethiopic">{t.sales.void}</span>
        </Button>
        <Button type="button" variant="quiet" onClick={onClose}>
          <span className="ethiopic">{t.common.cancel}</span>
        </Button>
      </div>
    </div>
  );
}
