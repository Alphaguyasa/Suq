/**
 * An in-memory replica that behaves like the Postgres side: upsert on id,
 * ignore duplicates on the append-only tables, filter by shop_id and a
 * watermark, and keep its OWN clock.
 *
 * Test-only. It exists because test 1 — two devices, both offline, both
 * selling the last unit — only proves anything if something actually stores
 * and merges the rows. Asserting against a mock would prove the mock.
 */
import { TIMESTAMP_COLUMNS, canonicalIso } from '@/lib/db';
import type { SyncedTable } from '@/lib/db';
import { MissingColumnError } from './client';
import type { SyncClient } from './client';

type Row = Record<string, unknown>;

const APPEND_ONLY: ReadonlySet<SyncedTable> = new Set(['sales', 'sale_items', 'stock_movements']);

export class FakeServer {
  readonly tables: Record<SyncedTable, Map<string, Row>> = {
    products: new Map(),
    sales: new Map(),
    sale_items: new Map(),
    stock_movements: new Map(),
  };

  /** The server's own clock, deliberately unrelated to Date.now(). */
  private clock = Date.parse('2026-07-31T12:00:00.000Z');

  offline = false;

  /**
   * Whether the received_at migration is applied. While it is, every row the
   * server stores is stamped with the SERVER's clock on arrival, as the
   * trigger does — whatever created_at the device sent.
   */
  hasReceivedAt = true;

  /**
   * Whether the products_last_write_wins trigger is applied. Without it the
   * server keeps whatever arrives last, so the till must not send old after new.
   */
  keepsNewerProduct = true;
  failUpsertsRemaining = 0;

  /**
   * Answer selects with timestamps as PostgREST prints timestamptz
   * (`2026-10-26T08:00:00.12+00:00`: an offset, trailing zeros trimmed)
   * instead of the `toISOString()` text the rows were stored with.
   */
  postgresTimestamps = false;

  /** PostgREST's max-rows: a select never returns more, whatever it asks for. */
  maxRows = 1000;

  /** Successful fetches left before the network drops; null = never drops. */
  fetchesBeforeOffline: number | null = null;

  /** Rows per fetch call, so a test can prove paging. */
  readonly fetchSizes: number[] = [];

  /** Rows per upsert call, so a test can prove batching. */
  readonly upsertBatchSizes: number[] = [];

  /**
   * What the migration does to rows already on the server: the column is
   * added with default now(), so every existing row reads as received at the
   * moment the migration ran.
   */
  applyReceivedAtMigration(): void {
    this.hasReceivedAt = true;
    for (const store of Object.values(this.tables)) {
      for (const [id, row] of store) store.set(id, { ...row, received_at: this.serverIso() });
    }
  }

  /** Jump the server clock to an absolute time (it only ever moves forward in tests). */
  setClock(iso: string): void {
    this.clock = Date.parse(iso);
  }

  tick(ms = 1000): void {
    this.clock += ms;
  }

  serverIso(): string {
    return new Date(this.clock).toISOString();
  }

  rows(table: SyncedTable): Row[] {
    return [...this.tables[table].values()];
  }

  count(table: SyncedTable): number {
    return this.tables[table].size;
  }

  /** Straight into the store, as though another till had already pushed. */
  seed(table: SyncedTable, rows: Row[]): void {
    for (const row of rows) this.tables[table].set(row.id as string, this.stamp(row));
  }

  onHand(productId: string): number {
    return this.rows('stock_movements')
      .filter((row) => row.product_id === productId)
      .reduce((sum, row) => sum + Number(row.qty_delta), 0);
  }

  client(): SyncClient {
    return {
      upsert: async (table, rows, appendOnly) => {
        this.assertReachable();

        if (this.failUpsertsRemaining > 0) {
          this.failUpsertsRemaining -= 1;
          throw new Error('connection reset by peer');
        }

        this.upsertBatchSizes.push(rows.length);
        const store = this.tables[table];

        // What Postgres says (21000) when one statement would update a row twice.
        if (!appendOnly && new Set((rows as Row[]).map((row) => row.id)).size < rows.length) {
          throw new Error(`${table}: ON CONFLICT DO UPDATE command cannot affect row a second time`);
        }

        for (const row of rows as Row[]) {
          const id = row.id as string;

          // ignoreDuplicates: an append-only row already here is identical.
          if (appendOnly && store.has(id)) continue;
          if (appendOnly !== APPEND_ONLY.has(table)) {
            throw new Error(`${table}: wrong append-only flag`);
          }

          // The products_last_write_wins trigger: an edit that is not newer
          // than the row already here is skipped (and not re-stamped).
          const existing = store.get(id);
          if (
            this.keepsNewerProduct &&
            !appendOnly &&
            existing &&
            String(row.updated_at) <= String(existing.updated_at)
          ) {
            continue;
          }

          store.set(id, this.stamp(row));
        }
      },

      fetchSince: async (table, shopId, column, after, limit) => {
        if (this.fetchesBeforeOffline !== null) {
          if (this.fetchesBeforeOffline === 0) this.offline = true;
          else this.fetchesBeforeOffline -= 1;
        }
        this.assertReachable();
        if (column === 'received_at' && !this.hasReceivedAt) {
          throw new MissingColumnError(table, column);
        }

        // Same semantics as the PostgREST query: strictly after the
        // (watermark, id) key, ordered by it, capped at max-rows.
        const key = (row: Row): [string, string] => [String(row[column]), String(row.id)];
        // Postgres compares the cursor as a timestamp, whatever its text.
        const afterValue = String(canonicalIso(after.value));
        const compare = (a: [string, string], b: [string, string]): number =>
          a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0;

        const page = this.rows(table)
          .filter((row) => {
            if (row.shop_id !== shopId) return false;
            const [value, id] = key(row);
            if (after.id === null) return value > afterValue;
            return compare([value, id], [afterValue, after.id]) > 0;
          })
          .sort((a, b) => compare(key(a), key(b)))
          .slice(0, Math.min(limit, this.maxRows));

        this.fetchSizes.push(page.length);
        return this.postgresTimestamps ? page.map((row) => postgresText(table, row)) : page;
      },

      serverNow: async () => {
        this.assertReachable();
        return this.serverIso();
      },
    };
  }

  /** The trigger: the server's arrival time, never the client's value. */
  private stamp(row: Row): Row {
    const { received_at: _client, ...rest } = row;
    return this.hasReceivedAt ? { ...rest, received_at: this.serverIso() } : rest;
  }

  private assertReachable(): void {
    if (this.offline) throw new Error('network unreachable');
  }
}

/** `2026-10-26T08:00:00.120Z` → `2026-10-26T08:00:00.12+00:00`, as Postgres prints it. */
export function toPostgresTimestamp(iso: string): string {
  return iso.replace(/\.(\d{3})Z$/, (_match, ms: string) => {
    const trimmed = ms.replace(/0+$/, '');
    return `${trimmed ? `.${trimmed}` : ''}+00:00`;
  });
}

function postgresText(table: SyncedTable, row: Row): Row {
  const copy: Row = { ...row };
  for (const column of [...TIMESTAMP_COLUMNS[table], 'received_at']) {
    const value = copy[column];
    if (typeof value === 'string') copy[column] = toPostgresTimestamp(value);
  }
  return copy;
}
