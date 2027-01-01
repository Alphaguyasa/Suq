import type { OutboxEntry, SuqDatabase, SyncedTable } from '@/lib/db';
import { db as defaultDb } from '@/lib/db';
import type { SyncClient } from './client';

/** BUILD_GUIDE 4.1: drain in id order, batches of 50. */
export const PUSH_BATCH_SIZE = 50;

/** Rows are immutable, so a duplicate arrival is a no-op rather than an overwrite. */
const APPEND_ONLY: ReadonlySet<SyncedTable> = new Set([
  'sales',
  'sale_items',
  'stock_movements',
]);

/** Fixed table order, so a batch cannot land parent-after-child. */
const TABLE_ORDER: SyncedTable[] = ['products', 'sales', 'sale_items', 'stock_movements'];

/** 2s doubling to a 60s cap. */
export function backoffMs(attempts: number): number {
  return Math.min(2000 * 2 ** Math.max(0, attempts - 1), 60_000);
}

/**
 * synced_at is local bookkeeping and has no column in Postgres. received_at
 * belongs to the server (a trigger overwrites it anyway); it is never stored
 * locally, but a payload that somehow carried one must not pretend to set it.
 *
 * sale_items.cost_snapshot has no column in production yet, and PostgREST
 * refuses a whole batch that names an unknown column — every sale would stop
 * syncing. It stays on the till until the column exists (ROADMAP item 13).
 */
function forWire(table: SyncedTable, payload: unknown): unknown {
  const { received_at: _server, ...rest } = payload as Record<string, unknown>;

  if (table === 'sales') {
    const { synced_at: _ignored, ...wire } = rest;
    return wire;
  }
  if (table === 'sale_items') {
    const { cost_snapshot: _localOnly, ...wire } = rest;
    return wire;
  }
  return rest;
}

export interface PushResult {
  pushed: number;
  /** True when the outbox still holds rows this run did not clear. */
  remaining: boolean;
  error?: string;
}

export interface PushOptions {
  /** Somebody asked for it: rows waiting out a failed try go now too. */
  retryNow?: boolean;
}

/**
 * Drain one batch.
 *
 * Every row carries a client-generated uuid, so a push that actually succeeded
 * but whose response was lost is a no-op on retry. That is what makes the
 * network's unreliability harmless (BUILD_GUIDE 4.1) — and it is why this
 * deletes outbox rows only after a confirmed success.
 */
export async function pushOnce(
  client: SyncClient,
  db: SuqDatabase = defaultDb,
  { retryNow = false }: PushOptions = {},
): Promise<PushResult> {
  const batch = await db.outbox.orderBy('id').limit(PUSH_BATCH_SIZE).toArray();
  if (batch.length === 0) return { pushed: 0, remaining: false };

  const ready = retryNow ? batch : batch.filter(isReady);
  if (ready.length === 0) return { pushed: 0, remaining: true };

  const byTable = new Map<SyncedTable, OutboxEntry[]>();
  for (const entry of ready) {
    const existing = byTable.get(entry.table);
    if (existing) existing.push(entry);
    else byTable.set(entry.table, [entry]);
  }

  for (const table of TABLE_ORDER) {
    const entries = byTable.get(table);
    if (!entries || entries.length === 0) continue;

    try {
      await client.upsert(
        table,
        newestPerRow(entries).map((entry) => forWire(table, entry.payload)),
        APPEND_ONLY.has(table),
      );
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);

      /*
       * Back off the WHOLE remainder of the batch, not just the table that
       * failed.
       *
       * Marking only the failing table meant the next drain skipped it (still
       * in backoff) and pushed the tables after it instead — so sale_items and
       * stock_movements landed in the cloud while their parent sale did not.
       * There are no foreign keys to catch that (deliberately, see the init
       * migration), so the owner dashboard would show stock moving with no
       * sale to explain it. Found rehearsing step 5 against the real project.
       *
       * Parent-first ordering is only a guarantee if a failure holds the whole
       * batch back.
       */
      const remainder = TABLE_ORDER.slice(TABLE_ORDER.indexOf(table)).flatMap(
        (later) => byTable.get(later) ?? [],
      );

      await recordFailure(db, remainder, message);
      return { pushed: 0, remaining: true, error: message };
    }

    // Confirmed success for this table — those rows are safe to forget, and so
    // is every older version of them that was waiting for its retry. Sent later,
    // it put the old price back on the server.
    await db.outbox.bulkDelete(
      upToPushed(batch, table, entries).map((entry) => entry.id as number),
    );
  }

  const remaining = (await db.outbox.count()) > 0;
  return { pushed: ready.length, remaining };
}

/**
 * One entry per row, the latest. `entries` is in the order they were queued.
 *
 * A product added and then corrected before the till got online is in the outbox
 * twice. Postgres refuses an upsert that names one row twice ("cannot affect row
 * a second time"), and refuses all of it, so the same batch failed on every retry
 * and nothing this till sold ever reached the server again. Each payload is the
 * whole row, so the newest one alone says everything the older ones did.
 */
function newestPerRow(entries: OutboxEntry[]): OutboxEntry[] {
  return [...new Map(entries.map((entry) => [entry.row_id, entry])).values()];
}

/**
 * The queued versions of the rows just pushed, up to the version that went out.
 * The batch starts at the oldest entry, so an older version is always in it; one
 * queued after the pushed version still has to go.
 */
function upToPushed(
  batch: OutboxEntry[],
  table: SyncedTable,
  pushed: OutboxEntry[],
): OutboxEntry[] {
  const newest = new Map(pushed.map((entry) => [entry.row_id, entry.id as number]));
  return batch.filter(
    (entry) => entry.table === table && (entry.id as number) <= (newest.get(entry.row_id) ?? -1),
  );
}

/**
 * A try that lies in the future means the clock was ahead then and has been
 * corrected since. A wrong date is itself a common reason for the push to fail
 * (the phone refuses the server's certificate), so waiting for that moment to
 * come round again kept every sale of the till off the server for as long as
 * the clock had been ahead.
 */
function isReady(entry: OutboxEntry): boolean {
  if (entry.attempts === 0) return true;

  const lastTried = Date.parse(entry.last_tried_at ?? entry.created_at);
  const waited = Date.now() - lastTried;
  return waited < 0 || waited >= backoffMs(entry.attempts);
}

async function recordFailure(
  db: SuqDatabase,
  entries: OutboxEntry[],
  message: string,
): Promise<void> {
  const now = new Date().toISOString();

  await db.transaction('rw', db.outbox, async () => {
    for (const entry of entries) {
      await db.outbox.update(entry.id as number, {
        attempts: entry.attempts + 1,
        last_error: message,
        last_tried_at: now,
      });
    }
  });
}

/** Drain until empty or something fails. Used on reconnect and cold start. */
export async function drainOutbox(
  client: SyncClient,
  db: SuqDatabase = defaultDb,
  { maxBatches = 100, ...options }: PushOptions & { maxBatches?: number } = {},
): Promise<PushResult> {
  let pushed = 0;

  for (let i = 0; i < maxBatches; i += 1) {
    const result = await pushOnce(client, db, options);
    pushed += result.pushed;

    if (result.error) return { ...result, pushed };
    if (!result.remaining) return { pushed, remaining: false };
    if (result.pushed === 0) return { pushed, remaining: true };
  }

  return { pushed, remaining: true };
}
