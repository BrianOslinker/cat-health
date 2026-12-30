import { DEVICE_SIGNAL_KEYS, type DeviceSignal } from 'shared';
import { flagSignal } from '../devices/signalBuilders.ts';

/** A box that may not stand firmly, by its own word. */
export const baseUnstableSignal = (): DeviceSignal =>
  flagSignal({ key: DEVICE_SIGNAL_KEYS.BASE_UNSTABLE, icon: 'scale' }, true, {
    key: 'devices.signals.values.check_feet',
  });
