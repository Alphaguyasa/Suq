import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addCashier, db, removeCashier } from '@/lib/db';
import { IDLE_TIMEOUT_MS, SESSION_KEY, initialiseLock, lockNow, resetLockState, unlockAs, useIdleLock, useLock } from './lock';

const lockState = () => renderHook(() => useLock()).result.current;

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  sessionStorage.clear();
  resetLockState();
});

describe('lock', () => {
  it('never locks a till with no cashiers', async () => {
    await initialiseLock();
    expect(lockState()).toMatchObject({ locked: false, ready: true });
  });

  it('locks a cold launch when cashiers exist', async () => {
    await addCashier('Abebe', '1234');
    await initialiseLock();
    expect(lockState()).toMatchObject({ locked: true, cashier: null });
  });

  it('stays unlocked across a full page load in the same tab', async () => {
    const cashier = await addCashier('Abebe', '1234');
    await initialiseLock();
    await unlockAs(cashier);

    // A full load: module state starts over, sessionStorage survives.
    resetLockState();
    await initialiseLock();
    expect(lockState()).toMatchObject({ locked: false, cashier: { id: cashier.id } });
  });

  it('locks again once the remembered unlock has been idle too long', async () => {
    const cashier = await addCashier('Abebe', '1234');
    await unlockAs(cashier);
    const stale = { cashierId: cashier.id, at: Date.now() - IDLE_TIMEOUT_MS - 1 };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(stale));

    resetLockState();
    await initialiseLock();
    expect(lockState().locked).toBe(true);
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('locks again when the clock was ahead at the last tap and has been corrected', async () => {
    const cashier = await addCashier('Abebe', '1234');
    await unlockAs(cashier);
    const ahead = { cashierId: cashier.id, at: Date.now() + 24 * 60 * 60 * 1000 };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(ahead));

    resetLockState();
    await initialiseLock();
    expect(lockState().locked).toBe(true);
  });

  it('locks again if the remembered cashier was removed', async () => {
    // Almaz is the owner; the last owner cannot be removed (ROADMAP item 32).
    await addCashier('Almaz', '5678', { owner: true });
    const abebe = await addCashier('Abebe', '1234');
    await unlockAs(abebe);
    await removeCashier(abebe.id);

    resetLockState();
    await initialiseLock();
    expect(lockState().locked).toBe(true);
  });

  it('"lock now" forgets the unlock, so a reload asks for the PIN', async () => {
    const cashier = await addCashier('Abebe', '1234');
    await initialiseLock();
    await unlockAs(cashier);
    lockNow();
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();

    resetLockState();
    await initialiseLock();
    expect(lockState().locked).toBe(true);
  });

  it('ignores a garbled session entry', async () => {
    await addCashier('Abebe', '1234');
    sessionStorage.setItem(SESSION_KEY, '{not json');
    await initialiseLock();
    expect(lockState().locked).toBe(true);
  });
});

describe('idle lock on a phone that was asleep', () => {
  afterEach(() => vi.restoreAllMocks());

  /** The clock moves on, and no timer fires: what a sleeping phone does. */
  function sleep(ms: number): void {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + ms);
  }

  async function unlockedTill(): Promise<() => void> {
    const cashier = await addCashier('Abebe', '1234');
    await initialiseLock();
    await unlockAs(cashier);
    return renderHook(() => useIdleLock(true)).unmount;
  }

  it('locks when the screen comes back', async () => {
    const stop = await unlockedTill();
    sleep(IDLE_TIMEOUT_MS + 1);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(lockState().locked).toBe(true));
    stop();
  });

  it('locks when the screen comes back to a clock that was set back', async () => {
    const stop = await unlockedTill();
    sleep(-60 * 60 * 1000);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(lockState().locked).toBe(true));
    stop();
  });

  it('locks at the first tap instead of starting five more minutes', async () => {
    const stop = await unlockedTill();
    sleep(IDLE_TIMEOUT_MS + 1);
    window.dispatchEvent(new Event('pointerdown'));
    await vi.waitFor(() => expect(lockState().locked).toBe(true));
    stop();
  });

  it('never locks a till that has no cashier to unlock it', async () => {
    await initialiseLock();
    const stop = renderHook(() => useIdleLock(true)).unmount;
    sleep(IDLE_TIMEOUT_MS + 1);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pointerdown'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(lockState().locked).toBe(false);
    stop();
  });

  it('stays unlocked after a short look away', async () => {
    const stop = await unlockedTill();
    sleep(IDLE_TIMEOUT_MS - 1000);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pointerdown'));
    expect(lockState().locked).toBe(false);
    stop();
  });
});
