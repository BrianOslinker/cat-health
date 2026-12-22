import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { SignalValue } from 'shared';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { coerceEpochDate } from '@/lib/formatRelativeTime';

/** How often the words are checked against the clock: the due time passes on its own. */
const CLOCK_TICK_MS = 30_000;

/**
 * What a `sleep` signal says, as one sentence: when the device is due to check
 * in, or that it was due. A time on another day names the day.
 */
export const SleepSummary: React.FC<{ value: SignalValue }> = ({ value }) => {
  const { t } = useTranslation();
  const { formatTime, formatDateTime, formatDateNumeric } = useFormatters();
  const [now, setNow] = React.useState(() => Date.now());

  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const due =
    value.kind === 'timestamp' ? coerceEpochDate(value.value) : undefined;
  if (!due) return null;

  const today = formatDateNumeric(due) === formatDateNumeric(new Date(now));
  const time = today ? formatTime(due) : formatDateTime(due);

  return (
    <>
      {due.getTime() < now
        ? t('devices.signals.sleep_overdue', { time })
        : t('devices.signals.sleep_next', { time })}
    </>
  );
};
