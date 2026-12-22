import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { GetDeviceFirmwareResponseDTO } from 'shared';
import {
  cancelDeviceFirmwareSend,
  getDeviceFirmware,
  sendDeviceFirmware,
  uploadDeviceFirmware,
} from '@/api/devices';

/** How often a page with an update waiting asks again. */
export const FIRMWARE_POLL_MS = 5_000;

export function isUpdateWaiting(
  firmware: GetDeviceFirmwareResponseDTO | undefined,
): boolean {
  return firmware?.sends.some((send) => send.state === 'waiting') ?? false;
}

export function useDeviceFirmware(deviceId: number) {
  return useQuery({
    queryKey: ['deviceFirmware', deviceId],
    queryFn: () => getDeviceFirmware(deviceId),
    refetchInterval: (query) =>
      isUpdateWaiting(query.state.data) ? FIRMWARE_POLL_MS : false,
  });
}

/** A change whose answer is the page as it then stands. */
function useFirmwareChange<TInput>(
  deviceId: number,
  change: (input: TInput) => Promise<GetDeviceFirmwareResponseDTO>,
) {
  const queryClient = useQueryClient();
  const queryKey = ['deviceFirmware', deviceId];
  return useMutation({
    mutationFn: change,
    onSuccess: async (firmware) => {
      // A read still under way would put the older page back.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, firmware);
    },
    // A refusal or a lost answer can leave the card behind what the server has.
    onError: () => queryClient.invalidateQueries({ queryKey }),
  });
}

export function useUploadDeviceFirmware(deviceId: number) {
  return useFirmwareChange(deviceId, (file: File) =>
    uploadDeviceFirmware(deviceId, file),
  );
}

export function useSendDeviceFirmware(deviceId: number) {
  return useFirmwareChange(deviceId, (fileId: number) =>
    sendDeviceFirmware(deviceId, fileId),
  );
}

export function useCancelDeviceFirmwareSend(deviceId: number) {
  return useFirmwareChange<void>(deviceId, () =>
    cancelDeviceFirmwareSend(deviceId),
  );
}
