import { useTranslation } from 'react-i18next';
import type { GetBatteryHistoryResponseDTO } from 'shared';
import type { TimePoint } from '@/components/charts/timePath';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';

const TIMES_BELOW_MS = 2 * 86_400_000;

/** The two ends of a battery box's chart, and how they are written and spoken. */
export function useHistorySpan() {
  const { t } = useTranslation();
  const { formatDayMonth, formatTime } = useFormatters();

  return (history: Pick<GetBatteryHistoryResponseDTO, 'from' | 'to'>) => {
    const from = Date.parse(history.from);
    const now = Date.parse(history.to);
    const edge = (at: number) => {
      const date = new Date(at);
      // In a short span both ends can fall on one day, so the time tells more.
      return now - from < TIMES_BELOW_MS
        ? `${formatDayMonth(date)}, ${formatTime(date)}`
        : formatDayMonth(date);
    };
    const spoken = (
      name: string,
      points: readonly TimePoint[],
      say: (value: number) => string,
    ) =>
      t('battery_history.spoken', {
        name,
        from: edge(from),
        to: edge(now),
        first: say(points[0].value),
        last: say(points[points.length - 1].value),
      });
    return { from, now, edge, spoken };
  };
}
