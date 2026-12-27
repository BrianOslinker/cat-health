import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BoxOrdersDTO } from 'shared';
import { changeBoxSettings, getBoxOrders, orderBoxClean } from '@/api/devices';

/** The box may wake and answer at any moment while the page is open. */
const POLL_MS = 10_000;
/** While it says every second or two what stands on the scale. */
const LIVE_POLL_MS = 2_000;

const queryKeyOf = (deviceId: number) => ['boxOrders', deviceId];

/** What waits for a box on a broker; null when its firmware takes nothing. */
export function useBoxOrders(deviceId: number, enabled = true) {
  return useQuery({
    enabled,
    queryKey: queryKeyOf(deviceId),
    queryFn: () => getBoxOrders(deviceId),
    refetchInterval: ({ state }) => (state.data?.live ? LIVE_POLL_MS : POLL_MS),
  });
}

function useOrder<T>(
  deviceId: number,
  mutationFn: (asked: T) => Promise<BoxOrdersDTO | null>,
) {
  const queryClient = useQueryClient();
  const queryKey = queryKeyOf(deviceId);
  return useMutation({
    mutationFn,
    onSuccess: async (orders) => {
      // A read still under way would put the older state back.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, orders);
    },
    onError: () => queryClient.invalidateQueries({ queryKey }),
  });
}

export const useChangeBoxSettings = (deviceId: number) =>
  useOrder(deviceId, (changes: Parameters<typeof changeBoxSettings>[1]) =>
    changeBoxSettings(deviceId, changes),
  );

export const useOrderBoxClean = (deviceId: number) =>
  useOrder(deviceId, (what: Parameters<typeof orderBoxClean>[1]) =>
    orderBoxClean(deviceId, what),
  );
