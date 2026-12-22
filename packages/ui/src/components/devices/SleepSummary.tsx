import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { SignalValue } from 'shared';
import { useDueTime } from '@/hooks/useDueTime';

/**
 * What a `sleep` signal says, as one sentence: when the device is due to check
 * in, or that it was due.
 */
export const SleepSummary: React.FC<{ value: SignalValue }> = ({ value }) => {
  const { t } = useTranslation();
  const due = useDueTime(value);
  if (!due) return null;

  const { time, overdue } = due;
  return (
    <>
      {overdue
        ? t('devices.signals.sleep_overdue', { time })
        : t('devices.signals.sleep_next', { time })}
    </>
  );
};
