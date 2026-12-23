import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { BatteryHistoryDays } from 'shared';
import { getBatteryHistory } from '@/api/devices';

/** Readings come about once an hour, so an open page need not ask often. */
const REFRESH_MS = 5 * 60_000;

export function useBatteryHistory(deviceId: number, days: BatteryHistoryDays) {
  return useQuery({
    queryKey: ['batteryHistory', deviceId, days],
    queryFn: () => getBatteryHistory(deviceId, days),
    refetchInterval: REFRESH_MS,
    // The old span stays up while the new one loads.
    placeholderData: keepPreviousData,
  });
}
