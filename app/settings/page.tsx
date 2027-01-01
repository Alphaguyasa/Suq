'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Field, Select, TextInput } from '@/components/ui/Field';
import { useOwnerApproval } from '@/components/ui/OwnerApproval';
import { SaveError } from '@/components/ui/SaveError';
import { OwnerPinRecovery } from '@/components/OwnerPinRecovery';
import {
  DuplicateCashierError,
  LastOwnerError,
  addCashier,
  classifyWriteError,
  getDevice,
  getSettings,
  isPrefixUsedByAnotherDevice,
  isValidPin,
  listCashiers,
  ownerIds,
  removeCashier,
  resetDevice,
  unsyncedSummary,
  updateSettings,
  db,
} from '@/lib/db';
import type { Cashier, WriteFailure } from '@/lib/db';
import { backupFileName, buildBackup, downloadFile, productsCsv, salesCsv } from '@/lib/backup/export';
import { useBilingual, useLang } from '@/lib/i18n';
import { lockNow } from '@/lib/lock/lock';
import { forgetCart } from '@/lib/sell/cart-store';
import { persistState, requestAndRecord } from '@/lib/storage/persist';
import type { PersistState } from '@/lib/storage/persist';

export default function SettingsPage() {
  const { t, other } = useBilingual();
  const { lang, setLang } = useLang();
  const router = useRouter();

  const settings = useLiveQuery(() => getSettings(), []);
  const device = useLiveQuery(() => getDevice().catch(() => null), []);
  const cashiers = useLiveQuery(() => listCashiers(), []);

  const [form, setForm] = useState({
    shop_name: '',
    shop_name_am: '',
    phone: '',
    address: '',
    receipt_footer_am: '',
    printer_width: '80',
  });
  const [prefix, setPrefix] = useState('');
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<WriteFailure>();

  /*
   * Warn, don't block: if site storage was cleared along with a reset, this
   * till's own old receipts carry a different device_id, and numbering
   * already continues past them.
   */
  const cleanedPrefix = prefix.trim().toUpperCase();
  const prefixInUse = useLiveQuery(
    () => (device ? isPrefixUsedByAnotherDevice(cleanedPrefix, device.device_id) : false),
    [cleanedPrefix, device?.device_id],
  );

  // Seed the form once the stored values arrive.
  useEffect(() => {
    if (!settings) return;
    setForm({
      shop_name: settings.shop_name,
      shop_name_am: settings.shop_name_am,
      phone: settings.phone,
      address: settings.address,
      receipt_footer_am: settings.receipt_footer_am,
      printer_width: String(settings.printer_width),
    });
  }, [settings]);

  /* On the code itself, not the row: every finished sync writes the row, and a
     half-typed code was replaced by the old one under the owner's fingers. */
  const storedPrefix = device?.device_prefix;
  useEffect(() => {
    if (storedPrefix !== undefined) setPrefix(storedPrefix);
  }, [storedPrefix]);

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setSaveError(undefined);

    try {
      await updateSettings({
        shop_name: form.shop_name.trim(),
        shop_name_am: form.shop_name_am.trim(),
        phone: form.phone.trim(),
        address: form.address.trim(),
        receipt_footer_am: form.receipt_footer_am.trim(),
        printer_width: form.printer_width === '58' ? 58 : 80,
      });

      const cleaned = prefix.trim().toUpperCase();
      if (cleaned && device && cleaned !== device.device_prefix) {
        await db.device_meta.update(device.id, { device_prefix: cleaned });
      } else if (device) {
        // Left empty: the till keeps its code, so show it.
        setPrefix(device.device_prefix);
      }
    } catch (cause) {
      console.error('[settings] not saved', cause);
      setSaved(false);
      setSaveError(classifyWriteError(cause));
      return;
    }

    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  if (settings === undefined) return null;

  return (
    <div className="flex max-w-2xl flex-col gap-10">
      <h1 className="ethiopic text-2xl font-semibold">{t.settings.title}</h1>

      <form onSubmit={handleSave} className="flex flex-col gap-5">
        <h2 className="ethiopic text-lg font-semibold">{t.settings.shopSection}</h2>

        <Field htmlFor="shop-name-am" label={t.settings.shopNameAm} sublabel={other.settings.shopNameAm}>
          <TextInput
            id="shop-name-am"
            value={form.shop_name_am}
            onChange={(event) => setForm((f) => ({ ...f, shop_name_am: event.target.value }))}
            className="ethiopic"
          />
        </Field>

        <Field htmlFor="shop-name" label={t.settings.shopName} sublabel={other.settings.shopName}>
          <TextInput
            id="shop-name"
            value={form.shop_name}
            onChange={(event) => setForm((f) => ({ ...f, shop_name: event.target.value }))}
          />
        </Field>

        <div className="grid gap-5 sm:grid-cols-2">
          <Field htmlFor="phone" label={t.settings.phone} sublabel={other.settings.phone}>
            <TextInput
              id="phone"
              type="tel"
              value={form.phone}
              onChange={(event) => setForm((f) => ({ ...f, phone: event.target.value }))}
              className="num"
            />
          </Field>

          <Field htmlFor="address" label={t.settings.address} sublabel={other.settings.address}>
            <TextInput
              id="address"
              value={form.address}
              onChange={(event) => setForm((f) => ({ ...f, address: event.target.value }))}
              className="ethiopic"
            />
          </Field>
        </div>

        <Field
          htmlFor="footer"
          label={t.settings.receiptFooter}
          sublabel={other.settings.receiptFooter}
        >
          <TextInput
            id="footer"
            value={form.receipt_footer_am}
            onChange={(event) => setForm((f) => ({ ...f, receipt_footer_am: event.target.value }))}
            className="ethiopic"
          />
        </Field>

        <h2 className="ethiopic pt-4 text-lg font-semibold">{t.settings.deviceSection}</h2>

        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            htmlFor="prefix"
            label={t.settings.devicePrefix}
            sublabel={other.settings.devicePrefix}
            hint={t.settings.devicePrefixHint}
            error={prefixInUse ? t.settings.devicePrefixInUse : undefined}
          >
            <TextInput
              id="prefix"
              value={prefix}
              maxLength={4}
              onChange={(event) => setPrefix(event.target.value.toUpperCase())}
              className="num"
            />
          </Field>

          <Field
            htmlFor="printer"
            label={t.settings.printerWidth}
            sublabel={other.settings.printerWidth}
          >
            <Select
              id="printer"
              value={form.printer_width}
              onChange={(event) => setForm((f) => ({ ...f, printer_width: event.target.value }))}
              className="num"
            >
              <option value="80">80 mm</option>
              <option value="58">58 mm</option>
            </Select>
          </Field>
        </div>

        <Field htmlFor="lang" label={t.settings.language} sublabel={other.settings.language}>
          <Select
            id="lang"
            value={lang}
            onChange={(event) => setLang(event.target.value === 'en' ? 'en' : 'am')}
            className="ethiopic"
          >
            <option value="am">{t.lang.amharic}</option>
            <option value="en">{t.lang.english}</option>
          </Select>
        </Field>

        <SaveError failure={saveError} testId="settings-save-error" />

        <div className="flex items-center gap-3">
          <Button type="submit" variant="money">
            <span className="ethiopic">{t.common.save}</span>
          </Button>
          {saved ? (
            <span className="ethiopic text-sm font-medium text-birr-ink">{t.settings.saved}</span>
          ) : null}
        </div>
      </form>

      <StorageSection />

      <BackupSection />

      <CashierSection cashiers={cashiers ?? []} />

      <section className="flex flex-col gap-3">
        <h2 className="ethiopic text-lg font-semibold">{t.auth.title}</h2>
        <ButtonLink href="/signin" variant="quiet">
          <span className="ethiopic">{t.auth.signIn}</span>
        </ButtonLink>
      </section>

      <DangerSection
        shopName={settings.shop_name_am || settings.shop_name}
        onReset={async () => {
          await resetDevice();
          forgetCart();
          router.push('/setup');
        }}
      />

      <Button type="button" variant="quiet" onClick={lockNow}>
        <span className="ethiopic">{t.lock.lockNow}</span>
      </Button>
    </div>
  );
}

type BackupResult = { ok: true; sales: number; products: number } | { ok: false };

/**
 * Builds a backup from IndexedDB on tap and hands it over as a file; works
 * offline. Shared by the backup section and the reset warning, which offers
 * the same download right where the data is about to be lost.
 */
function useBackupExport() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BackupResult>();

  async function exportBackup(kind: 'json' | 'csv' | 'products') {
    setBusy(true);
    setResult(undefined);
    try {
      const backup = await buildBackup();
      if (kind === 'json') {
        downloadFile(backupFileName(backup, 'json'), JSON.stringify(backup, null, 2), 'application/json');
      } else if (kind === 'csv') {
        downloadFile(backupFileName(backup, 'csv'), salesCsv(backup), 'text/csv;charset=utf-8');
      } else {
        downloadFile(backupFileName(backup, 'csv', 'products'), productsCsv(backup), 'text/csv;charset=utf-8');
      }
      // Void rows are sales too, but not ones the owner would count.
      const sales = backup.sales.filter((sale) => !sale.voids_sale_id).length;
      setResult({ ok: true, sales, products: backup.products.length });
    } catch (cause) {
      console.error('[settings] backup failed', cause);
      setResult({ ok: false });
    } finally {
      setBusy(false);
    }
  }

  return { busy, result, exportBackup };
}

function BackupResultText({ result }: { result: BackupResult | undefined }) {
  const { t } = useBilingual();
  if (!result) return null;
  return <>{result.ok ? t.settings.backupDone(result.sales, result.products) : t.settings.backupFailed}</>;
}

/**
 * For a shop that never signs in, this is the only copy of its history that
 * is not on the till itself.
 */
function BackupSection() {
  const { t, other } = useBilingual();
  const { busy, result, exportBackup } = useBackupExport();

  return (
    <section className="flex flex-col gap-3" aria-labelledby="backup-heading">
      <h2 id="backup-heading" className="ethiopic text-lg font-semibold">
        {t.settings.backupSection}
        <span className="ml-2 text-sm font-normal text-muted">{other.settings.backupSection}</span>
      </h2>
      <p className="ethiopic max-w-prose text-sm text-muted">{t.settings.backupHint}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="quiet" disabled={busy} onClick={() => void exportBackup('json')}>
          <span className="ethiopic">{t.settings.backupJson}</span>
        </Button>
        <Button type="button" variant="quiet" disabled={busy} onClick={() => void exportBackup('csv')}>
          <span className="ethiopic">{t.settings.backupCsv}</span>
        </Button>
        <Button type="button" variant="quiet" disabled={busy} onClick={() => void exportBackup('products')}>
          <span className="ethiopic">{t.settings.backupProducts}</span>
        </Button>
      </div>
      <p role="status" data-testid="backup-result" className="ethiopic text-sm empty:hidden">
        <BackupResultText result={result} />
      </p>
    </section>
  );
}

/**
 * Whether the browser may evict this till's data. Read live rather than from
 * the recorded first-run answer: the browser can grant it later (after the
 * app is installed, say), and this should say what is true now.
 */
function StorageSection() {
  const { t, other } = useBilingual();
  const [state, setState] = useState<PersistState | null>(null);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    let live = true;
    void persistState().then((current) => {
      if (live) setState(current);
    });
    return () => {
      live = false;
    };
  }, []);

  async function handleRetry() {
    setAsking(true);
    try {
      setState(await requestAndRecord());
    } finally {
      setAsking(false);
    }
  }

  const message =
    state === 'granted'
      ? t.settings.storageGranted
      : state === 'denied'
        ? t.settings.storageDenied
        : state === 'unsupported'
          ? t.settings.storageUnsupported
          : t.settings.storageChecking;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="storage-heading">
      <h2 id="storage-heading" className="ethiopic text-lg font-semibold">
        {t.settings.storageSection}
        <span className="ml-2 text-sm font-normal text-muted">{other.settings.storageSection}</span>
      </h2>

      <p
        data-testid="storage-persist"
        data-state={state ?? 'checking'}
        aria-live="polite"
        // Colour on the rule, not the text: ochre text on paper is too faint
        // to read in a sunlit shop.
        className={`ethiopic max-w-prose border-l-4 pl-3 text-sm ${
          state === 'granted' ? 'border-birr' : state === null ? 'border-rule text-muted' : 'border-ochre'
        }`}
      >
        {message}
      </p>

      {state === 'denied' ? (
        <>
          <p className="ethiopic max-w-prose text-sm text-muted">{t.settings.storageHint}</p>
          <Button type="button" variant="quiet" disabled={asking} onClick={() => void handleRetry()}>
            <span className="ethiopic">{t.settings.storageRetry}</span>
          </Button>
        </>
      ) : null}
    </section>
  );
}

function CashierSection({ cashiers }: { cashiers: Cashier[] }) {
  const { t, other } = useBilingual();
  const owners = ownerIds(cashiers);
  const [lastOwner, setLastOwner] = useState(false);
  const [makeOwner, setMakeOwner] = useState(false);
  const owner = useOwnerApproval('cashier-owner-pin');
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string>();
  const [saveError, setSaveError] = useState<WriteFailure>();
  // A second tap in the same task would call the cashier just added a duplicate.
  const inFlight = useRef(false);

  async function handleAdd(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await add();
    } finally {
      inFlight.current = false;
    }
  }

  async function add() {
    setSaveError(undefined);

    if (!name.trim()) return setError(t.common.required);
    if (!isValidPin(pin)) return setError(t.settings.pinHint);

    setError(undefined);
    try {
      // Who may sell is the owner's call (ROADMAP item 32).
      if (!(await owner.approve())) return;
      await addCashier(name, pin, { owner: makeOwner });
    } catch (cause) {
      // Name and PIN were checked above, so anything but a duplicate is the
      // storage refusing the write: say so in the cashier's language, never
      // with the browser's English message.
      if (cause instanceof DuplicateCashierError) {
        setError(t.settings.duplicateCashier);
      } else {
        console.error('[settings] cashier not added', cause);
        setSaveError(classifyWriteError(cause));
      }
      return;
    }

    setName('');
    setPin('');
    setMakeOwner(false);
  }

  async function handleRemove(id: string) {
    setSaveError(undefined);
    setLastOwner(false);
    try {
      if (!(await owner.approve())) return;
      await removeCashier(id);
    } catch (cause) {
      // Nobody would be left to approve a void.
      if (cause instanceof LastOwnerError) {
        setLastOwner(true);
        return;
      }
      console.error('[settings] cashier not removed', cause);
      setSaveError(classifyWriteError(cause));
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <h2 className="ethiopic text-lg font-semibold">{t.settings.cashiersSection}</h2>

      {cashiers.length === 0 ? (
        <p className="ethiopic text-sm text-muted">{t.settings.noCashiers}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-rule border-y border-rule">
          {cashiers.map((cashier) => (
            <li key={cashier.id} className="flex items-center justify-between gap-3 py-2">
              <span className="flex items-center gap-2">
                <span className="ethiopic text-sm">{cashier.name}</span>
                {owners.has(cashier.id) ? (
                  <span className="ethiopic rounded-full bg-birr/10 px-2 py-0.5 text-xs font-medium text-birr-ink">
                    {t.settings.ownerBadge}
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                onClick={() => void handleRemove(cashier.id)}
                className="ethiopic min-h-touch px-2 text-sm text-muted"
              >
                {t.settings.removeCashier}
              </button>
            </li>
          ))}
        </ul>
      )}

      {lastOwner ? (
        <p data-testid="last-owner" className="ethiopic text-sm font-medium text-ochre-ink">
          {t.settings.lastOwner}
        </p>
      ) : null}

      <form onSubmit={handleAdd} className="grid items-end gap-3 sm:grid-cols-[1fr_auto_auto]">
        <Field htmlFor="cashier-name" label={t.settings.cashierName} sublabel={other.settings.cashierName} error={error}>
          <TextInput
            id="cashier-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="ethiopic"
          />
        </Field>

        <Field htmlFor="cashier-pin" label={t.lock.pin} sublabel={other.lock.pin} hint={t.settings.pinHint}>
          <TextInput
            id="cashier-pin"
            inputMode="numeric"
            maxLength={4}
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))}
            className="num w-24 text-center"
          />
        </Field>

        <Button type="submit" variant="primary">
          <span className="ethiopic">{t.settings.addCashier}</span>
        </Button>

        <label className="flex min-h-touch items-center gap-3 sm:col-span-3">
          <input
            id="cashier-owner"
            type="checkbox"
            checked={makeOwner}
            onChange={(event) => setMakeOwner(event.target.checked)}
            className="size-5 accent-[var(--color-ink)]"
          />
          <span className="flex flex-col leading-tight">
            <span className="ethiopic text-sm font-medium">{t.settings.makeOwner}</span>
            <span className="text-xs text-muted">{other.settings.makeOwner}</span>
          </span>
        </label>
      </form>

      {/* One approval field for adding and removing: the owner types it, then taps. */}
      {owner.field}
      {owner.needed ? <OwnerPinRecovery idPrefix="settings-recover" /> : null}

      <SaveError failure={saveError} testId="cashier-error" />
    </section>
  );
}

function DangerSection({ shopName, onReset }: { shopName: string; onReset: () => Promise<void> }) {
  const { t, other } = useBilingual();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string>();
  const [saveError, setSaveError] = useState<WriteFailure>();

  // Live: a push that lands while this screen is open changes what a reset would lose.
  const unsynced = useLiveQuery(() => unsyncedSummary(), []);
  const backup = useBackupExport();

  const armed = typed.trim() === shopName.trim() && shopName.trim() !== '';
  // A reset erases the till: a cashier needs the owner's PIN (ROADMAP item 32).
  const owner = useOwnerApproval('reset-owner-pin');

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-alarm/40 p-4">
      <h2 className="ethiopic text-lg font-semibold text-alarm">{t.settings.dangerSection}</h2>
      <p className="ethiopic max-w-prose text-sm text-muted">{t.settings.resetWarning}</p>

      {unsynced === undefined ? null : unsynced.total > 0 || unsynced.cashCloses > 0 ? (
        <div
          data-testid="reset-unsynced"
          className="flex flex-col gap-3 rounded-lg border border-ochre/40 bg-ochre/10 p-3"
        >
          {unsynced.total > 0 ? (
            <p className="ethiopic max-w-prose text-sm font-medium text-ochre-ink">
              {t.settings.resetUnsynced(unsynced.total, unsynced.sales)}
            </p>
          ) : null}
          {unsynced.cashCloses > 0 ? (
            <p data-testid="reset-cash-closes" className="ethiopic max-w-prose text-sm font-medium text-ochre-ink">
              {t.settings.resetCashCloses(unsynced.cashCloses)}
            </p>
          ) : null}
          <Button
            type="button"
            variant="quiet"
            disabled={backup.busy}
            onClick={() => void backup.exportBackup('json')}
          >
            <span className="ethiopic">{t.settings.resetBackupFirst}</span>
          </Button>
          <p role="status" data-testid="reset-backup-result" className="ethiopic text-sm empty:hidden">
            <BackupResultText result={backup.result} />
          </p>
        </div>
      ) : (
        <p data-testid="reset-all-synced" className="ethiopic max-w-prose text-sm text-birr-ink">
          {t.settings.resetAllSynced}
        </p>
      )}

      <Field
        htmlFor="reset-confirm"
        label={t.settings.resetConfirmLabel}
        sublabel={other.settings.resetConfirmLabel}
        error={error}
      >
        <TextInput
          id="reset-confirm"
          value={typed}
          placeholder={shopName}
          onChange={(event) => {
            setTyped(event.target.value);
            setError(undefined);
          }}
          className="ethiopic"
        />
      </Field>

      {owner.field}

      <Button
        type="button"
        variant="danger"
        disabled={!armed}
        onClick={() => {
          if (!armed) return setError(t.settings.resetMismatch);
          setSaveError(undefined);
          owner
            .approve()
            .then((approved) => (approved ? onReset() : undefined))
            .catch((cause: unknown) => {
              console.error('[settings] reset failed', cause);
              setSaveError(classifyWriteError(cause));
            });
        }}
      >
        <span className="ethiopic">{t.settings.resetDevice}</span>
      </Button>

      <SaveError failure={saveError} testId="reset-error" />
    </section>
  );
}
