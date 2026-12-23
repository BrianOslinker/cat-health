import type { WeighInDTO } from 'shared';

import { useDevices } from '@/hooks/queries/deviceQueries';
import { boxesOf } from './weighInModel';

export function useWeighBoxes(weighIns: readonly WeighInDTO[]) {
  const { data: devices } = useDevices();
  const litterboxIds = (devices ?? [])
    .filter((device) => device.type === 'litterbox')
    .map((device) => device.id)
    .sort((a, b) => a - b);
  return boxesOf(weighIns, litterboxIds);
}
