import type { DeviceControlsDTO, DeviceType, SettingControl } from 'shared';

import { isMonitoringDevice } from './deviceMonitoring.ts';

export type DeviceDetailsTabId =
  | 'overview'
  | 'history'
  | 'camera'
  | 'recognition'
  | 'settings';

const OVERVIEW_HISTORY: DeviceDetailsTabId[] = ['overview', 'history'];

const ACTIVITY_PEER_TABS: DeviceDetailsTabId[] = ['camera', 'recognition'];

/** Settings that configure the device, which the Settings tab edits. */
export function deviceConfigSettings(device: {
  controls?: DeviceControlsDTO;
}): SettingControl[] {
  return (
    device.controls?.settings.filter(
      (setting) => setting.placement === 'setting',
    ) ?? []
  );
}

export function getDeviceDetailsTabs(device: {
  type: DeviceType;
}): DeviceDetailsTabId[] {
  const hasActivity = device.type !== 'camera' && isMonitoringDevice(device);
  return [
    ...OVERVIEW_HISTORY,
    ...(hasActivity ? ACTIVITY_PEER_TABS : []),
    'settings',
  ];
}

/** The page address of one of a device's tabs; Overview is the bare page. */
export function deviceTabSearch(tab: DeviceDetailsTabId): string {
  return tab === 'overview' ? '' : `?tab=${tab}`;
}

export function deviceSettingsPath(deviceId: number | string): string {
  return `/devices/${deviceId}${deviceTabSearch('settings')}`;
}
