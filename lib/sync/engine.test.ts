import { afterEach, expect, it, vi } from 'vitest';
import { clearAllTables, db, localWrite, registerDevice } from '@/lib/db';
import { getEngineState, resetEngineState, setAuthed, startSyncEngine, syncNow } from './engine';
import { FakeServer } from './fake-server';
import { SHOP, makeProduct } from './sync-test-helpers';

vi.mock('@/lib/supabase/client', async (original) => ({
  ...(await original<typeof import('@/lib/supabase/client')>()),
  isSupabaseConfigured: () => true,
}));

afterEach(() => resetEngineState());

/** A till with one product to send whose last try failed a moment ago. */
async function tillWithARowNotDueYet() {
  await clearAllTables();
  await registerDevice({ shop_id: SHOP, device_prefix: 'A1', cashier_name: 'T' });
  await localWrite('products', makeProduct());
  const [queued] = await db.outbox.toArray();
  await db.outbox.update(queued!.id as number, { attempts: 3, last_tried_at: new Date().toISOString() });

  const server = new FakeServer();
  const client = server.client();
  return { server, client, upsert: vi.spyOn(client, 'upsert'), now: vi.spyOn(client, 'serverNow') };
}

it('"Sync now" tries at once, also a row that is waiting for its next turn', async () => {
  const { server, client } = await tillWithARowNotDueYet();
  setAuthed(true);
  await syncNow(client);

  expect(server.count('products')).toBe(1);
  expect(getEngineState()).toMatchObject({ lastError: null, lastSyncAt: expect.any(String) as string });
});

it('a round that only finds waiting rows keeps the reason and claims no sync', async () => {
  const { server, client, upsert, now } = await tillWithARowNotDueYet();
  server.failUpsertsRemaining = 1;
  setAuthed(true);
  await syncNow(client);
  expect(getEngineState()).toMatchObject({ lastError: 'connection reset by peer', lastSyncAt: null });

  startSyncEngine(client);
  await vi.waitFor(() => expect(now).toHaveBeenCalledTimes(1)); // the round went on to its pull
  await vi.waitFor(() => expect(getEngineState().syncing).toBe(false));

  expect(upsert).toHaveBeenCalledTimes(1);
  expect(getEngineState()).toMatchObject({ lastError: 'connection reset by peer', lastSyncAt: null });
});
