import type { GetBatteryHistoryResponseDTO } from 'shared';
import type { TimePoint } from '@/components/charts/timePath';

const DAY_MS = 86_400_000;

/**
 * The line from the last reading down to where the battery needs charging, or
 * null when there is no telling. It covers no more time than the readings do,
 * so they keep at least half of the chart.
 */
export function batteryEstimate({
  from,
  to,
  latest,
  daysLeft,
  reservePercent,
}: Pick<
  GetBatteryHistoryResponseDTO,
  'from' | 'to' | 'latest' | 'daysLeft' | 'reservePercent'
>): TimePoint[] | null {
  if (!daysLeft || latest === null || latest.percent === null) return null;
  if (latest.percent <= reservePercent) return null;
  const start = { at: Date.parse(latest.at), value: latest.percent };
  const now = Date.parse(to);
  const emptyAt = now + daysLeft * DAY_MS;
  const end = Math.min(emptyAt, now + (now - Date.parse(from)));
  const share = (end - start.at) / (emptyAt - start.at);
  return [
    start,
    { at: end, value: start.value + (reservePercent - start.value) * share },
  ];
}
