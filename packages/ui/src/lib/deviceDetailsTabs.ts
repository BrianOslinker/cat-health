import type { DeviceControlsDTO, DeviceType, SettingControl } from 'shared';

import { deviceHasIntegratedCamera } from './cameraConfig.ts';
import { isMonitoringDevice } from './deviceMonitoring.ts';

export type DeviceDetailsTabId =
  | 'overview'
  | 'history'
  | 'camera'
  | 'recognition'
  | 'settings';

const OVERVIEW_HISTORY: DeviceDetailsTabId[] = ['overview', 'history'];

const CAMERA_TABS: DeviceDetailsTabId[] = ['camera', 'recognition'];

interface DeviceCameraFacts {
  camera_link?: unknown;
  state?: unknown;
  config?: unknown;
}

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

/** Whether a device has a camera to look through, its own or a linked one. */
export const hasCamera = (device: DeviceCameraFacts): boolean =>
  device.camera_link != null || deviceHasIntegratedCamera(device);

/**
 * A device without a camera has no camera tabs but the one asked for by name:
 * Settings adds a camera that way, and one unlinked elsewhere takes no open tab,
 * with its edits, away.
 */
export function getDeviceDetailsTabs(
  device: DeviceCameraFacts & { type: DeviceType },
  askedTab: string | null = null,
): DeviceDetailsTabId[] {
  const cameraTabs = (): DeviceDetailsTabId[] => {
    if (!isMonitoringDevice(device)) return [];
    if (hasCamera(device)) return CAMERA_TABS;
    return CAMERA_TABS.filter((tab) => tab === askedTab);
  };
  return [...OVERVIEW_HISTORY, ...cameraTabs(), 'settings'];
}

/** The page address of one of a device's tabs; Overview is the bare page. */
export function deviceTabSearch(tab: DeviceDetailsTabId): string {
  return tab === 'overview' ? '' : `?tab=${tab}`;
}

export function deviceSettingsPath(deviceId: number | string): string {
  return `/devices/${deviceId}${deviceTabSearch('settings')}`;
}
