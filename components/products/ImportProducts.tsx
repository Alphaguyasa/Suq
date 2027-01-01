'use client';

import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { SaveError } from '@/components/ui/SaveError';
import { useT } from '@/lib/i18n';
import type { Dict } from '@/lib/i18n';
import { parseProductCsv } from '@/lib/seed/csv';
import type { CsvError } from '@/lib/seed/csv';
import { importProducts } from '@/lib/seed/import';
import type { ImportResult } from '@/lib/seed/import';

/**
 * Choose a CSV, see what happened to every row. Used by first-run setup and by
 * Products → Import, so both report a bad row the same way.
 */
export function ImportProducts({
  id,
  approve,
  onBusy,
}: {
  id: string;
  /** Asked before the file is read; false leaves the till unchanged. */
  approve?: () => Promise<boolean>;
  onBusy?: (busy: boolean) => void;
}) {
  const t = useT();
  /* Kept as data, not text, so switching language re-renders the report. */
  const [result, setResult] = useState<ImportResult>();
  const [errors, setErrors] = useState<CsvError[]>([]);
  const [unreadable, setUnreadable] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;

    setBusy(true);
    onBusy?.(true);
    setResult(undefined);
    setErrors([]);
    setUnreadable(false);
    try {
      if (approve && !(await approve())) return;

      const parsed = parseProductCsv(await file.text());
      setErrors(parsed.errors);
      // Never throws for a row: failed rows come back in the result.
      setResult(await importProducts(parsed.products));
    } catch (cause) {
      console.error('[products] import file unreadable', cause);
      setUnreadable(true);
    } finally {
      // The same file can be chosen again: after a wrong PIN, or once fixed.
      input.value = '';
      setBusy(false);
      onBusy?.(false);
    }
  }

  const messages = [
    ...errors.map((error) => csvErrorText(t, error)),
    ...(result?.failed ?? []).map((row) => t.setup.csvErrors.notSaved(row.row, row.name)),
  ];

  return (
    <>
      <input
        id={id}
        type="file"
        accept=".csv,text/csv"
        aria-label={t.setup.importHint}
        onChange={(event) => void handleFile(event)}
        disabled={busy}
        className="ethiopic min-h-touch w-full rounded-lg border border-rule p-3 text-sm"
      />

      {unreadable ? (
        <p role="alert" className="ethiopic text-sm font-medium text-ochre-ink">
          {t.setup.importFailed}
        </p>
      ) : null}

      {result ? (
        <p
          role="status"
          data-testid="import-summary"
          className="ethiopic flex flex-wrap gap-x-3 text-sm font-medium"
        >
          <span className="text-birr-ink">{t.setup.imported(result.created)}</span>
          {result.skipped > 0 ? (
            <span className="text-muted">{t.setup.importSkipped(result.skipped)}</span>
          ) : null}
          {result.failed.length > 0 ? (
            <span className="text-ochre-ink">{t.setup.importNotSaved(result.failed.length)}</span>
          ) : null}
        </p>
      ) : null}

      <SaveError failure={result?.failed[0]?.failure} testId="import-error" />

      {messages.length > 0 ? (
        <ul className="flex flex-col gap-1 rounded-lg border border-ochre/40 bg-ochre/10 p-3 text-xs text-ochre-ink">
          {messages.slice(0, 5).map((message) => (
            <li key={message} className="ethiopic">
              {message}
            </li>
          ))}
          {messages.length > 5 ? (
            <li className="ethiopic">{t.setup.importMore(messages.length - 5)}</li>
          ) : null}
        </ul>
      ) : null}
    </>
  );
}

function csvErrorText(t: Dict, error: CsvError): string {
  switch (error.code) {
    case 'empty':
      return t.setup.csvErrors.empty;
    case 'noNameColumn':
      return t.setup.csvErrors.noNameColumn;
    case 'noName':
      return t.setup.csvErrors.noName(error.row);
    case 'badBarcode':
      return t.setup.csvErrors.badBarcode(error.row, error.value);
    case 'badPrice':
      return t.setup.csvErrors.badPrice(error.row, error.column, error.value);
    case 'badQuantity':
      return t.setup.csvErrors.badQuantity(error.row, error.column, error.value);
  }
}
