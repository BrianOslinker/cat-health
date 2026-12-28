import * as React from 'react';
import { formatCalendarDate } from '@/lib/utils';

const CLOCK_TICK_MS = 60_000;

/**
 * Today's calendar date, kept right on a page left open past midnight. Timers
 * stop while a phone has the page in the background, so it also looks when the
 * page shows again.
 */
export function useToday(timezone: string): string {
  const [now, setNow] = React.useState(() => new Date());

  React.useEffect(() => {
    const look = () => setNow(new Date());
    const timer = setInterval(look, CLOCK_TICK_MS);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, []);

  return formatCalendarDate(now, timezone);
}
