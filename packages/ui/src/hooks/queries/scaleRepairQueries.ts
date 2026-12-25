import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getScaleRepair, setScaleRepaired } from '@/api/devices';

/** The note about a repair leaves by itself once it is old. */
const REFRESH_MS = 5 * 60_000;

export function useScaleRepair(deviceId: number) {
  return useQuery({
    queryKey: ['scaleRepair', deviceId],
    queryFn: () => getScaleRepair(deviceId),
    refetchInterval: REFRESH_MS,
  });
}

/** Says the wiring was repaired, or takes that back, and refreshes every page that shows the warning. */
export function useSetScaleRepaired(deviceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (repaired: boolean) => setScaleRepaired(deviceId, repaired),
    onSettled: () =>
      Promise.all(
        [
          ['scaleRepair', deviceId],
          ['device', deviceId],
          ['devices'],
          ['litterboxTrends'],
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ),
  });
}
