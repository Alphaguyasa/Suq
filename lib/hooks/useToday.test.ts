import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localDayKey } from '@/lib/sales/grouping';
import { useToday } from './useToday';

const key = (date: Date) => localDayKey(date.toISOString());

describe('useToday', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 1, 23, 59, 0));
  });
  afterEach(() => vi.useRealTimers());

  it('moves on at midnight, and is the same object until then', () => {
    const { result } = renderHook(() => useToday());
    const first = result.current;
    act(() => void vi.advanceTimersByTime(30_000));
    expect(result.current).toBe(first);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(key(result.current)).toBe('2027-01-02');
  });

  it('holds the day while it may not move, and catches up after', () => {
    const { result, rerender } = renderHook(({ mayMove }) => useToday(mayMove), {
      initialProps: { mayMove: false },
    });
    act(() => void vi.advanceTimersByTime(3_600_000));
    expect(key(result.current)).toBe('2027-01-01');
    rerender({ mayMove: true });
    expect(key(result.current)).toBe('2027-01-02');
  });

  it('looks again when a sleeping phone comes back', () => {
    const { result } = renderHook(() => useToday());
    vi.setSystemTime(new Date(2027, 0, 3, 8, 0, 0));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(key(result.current)).toBe('2027-01-03');
  });
});
