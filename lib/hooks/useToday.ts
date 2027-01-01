'use client';

import { useEffect, useState } from 'react';
import { localDayKey } from '@/lib/sales/grouping';

const CHECK_EVERY_MS = 60_000;

/**
 * A moment in the current day, which changes only when the day does.
 *
 * A till is left on for days. A page that worked out "today" when it opened
 * still calls yesterday today in the morning. While `mayMove` is false the day
 * stays where it is, and catches up when it turns true.
 */
export function useToday(mayMove = true): Date {
  const [day, setDay] = useState(() => new Date());

  useEffect(() => {
    if (!mayMove) return;
    const check = () =>
      setDay((current) => {
        const now = new Date();
        return localDayKey(now.toISOString()) === localDayKey(current.toISOString()) ? current : now;
      });
    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    // Timers sleep with the phone; coming back is when it matters.
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [mayMove]);

  return day;
}
