import * as React from 'react';
import type { GetDeviceResponseDTO } from 'shared';
import { deviceEntities } from '@/lib/deviceEntities';
import { resolveDevicePage } from './devicePageRegistry';

interface ProviderDeviceViewProps {
  device: GetDeviceResponseDTO;
}

export const ProviderDeviceView: React.FC<ProviderDeviceViewProps> = ({
  device,
}) =>
  React.createElement(resolveDevicePage(device), {
    device,
    ...deviceEntities(device),
  });
