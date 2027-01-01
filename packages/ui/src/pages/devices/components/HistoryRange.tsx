import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { BATTERY_HISTORY_DAYS, type BatteryHistoryDays } from 'shared';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { DEFAULT_HISTORY_DAYS } from './historyDays';

const SHORTEST_RANGE_MS = Math.min(...BATTERY_HISTORY_DAYS) * 86_400_000;

interface HistoryRangeProps {
  days: BatteryHistoryDays;
  onDaysChange: (days: BatteryHistoryDays) => void;
  /** How long the readings shown now span. */
  spanMs: number;
}

/** How far back a battery box's chart goes. */
export const HistoryRange: React.FC<HistoryRangeProps> = ({
  days,
  onDaysChange,
  spanMs,
}) => {
  const { t } = useTranslation();
  // While every range would show the same readings there is nothing to pick.
  if (days === DEFAULT_HISTORY_DAYS && spanMs <= SHORTEST_RANGE_MS) return null;
  return (
    <SegmentedControl
      aria-label={t('battery_history.range')}
      options={BATTERY_HISTORY_DAYS.map((count) => ({
        value: String(count),
        label: t('battery_history.days', { count }),
      }))}
      value={String(days)}
      onValueChange={(value) => {
        const chosen = BATTERY_HISTORY_DAYS.find(
          (count) => String(count) === value,
        );
        if (chosen) onDaysChange(chosen);
      }}
    />
  );
};
