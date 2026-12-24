import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getStayAwake, setStayAwake } from '@/api/devices';

/** A box may wake, or fall asleep, at any moment while the page is open. */
const POLL_MS = 5_000;

export function useStayAwake(deviceId: number) {
  return useQuery({
    queryKey: ['stayAwake', deviceId],
    queryFn: () => getStayAwake(deviceId),
    refetchInterval: POLL_MS,
  });
}

export function useSetStayAwake(deviceId: number) {
  const queryClient = useQueryClient();
  const queryKey = ['stayAwake', deviceId];
  return useMutation({
    mutationFn: (on: boolean) => setStayAwake(deviceId, on),
    onSuccess: async (stayAwake) => {
      // A read still under way would put the older state back.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, stayAwake);
    },
    onError: () => queryClient.invalidateQueries({ queryKey }),
  });
}
