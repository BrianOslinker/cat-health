import * as React from 'react';
import type { SignalValue } from 'shared';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { coerceEpochDate } from '@/lib/formatRelativeTime';

/** How often the words are checked against the clock: the due time passes on its own. */
const CLOCK_TICK_MS = 30_000;

/**
 * When a `sleep` signal says the device is due, or null for no time. A time on
 * another day names the day.
 */
export function useDueTime(
  value: SignalValue | undefined,
): { time: string; overdue: boolean } | null {
  const { formatTime, formatDateTime, formatDateNumeric } = useFormatters();
  const [now, setNow] = React.useState(() => Date.now());

  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const due =
    value?.kind === 'timestamp' ? coerceEpochDate(value.value) : undefined;
  if (!due) return null;

  const today = formatDateNumeric(due) === formatDateNumeric(new Date(now));
  return {
    time: today ? formatTime(due) : formatDateTime(due),
    overdue: due.getTime() < now,
  };
}
