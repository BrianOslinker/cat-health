import { DEVICE_SIGNAL_KEYS, type DeviceSignal } from 'shared';
import { flagSignal } from '../devices/signalBuilders.ts';

/** A scale that cannot be relied on, naming its sensors where it can. */
export function scaleFaultSignal(sensors: readonly number[]): DeviceSignal {
  return flagSignal(
    { key: DEVICE_SIGNAL_KEYS.SCALE_FAULT, icon: 'scale' },
    true,
    sensors.length > 0
      ? {
          key: 'devices.signals.values.check_sensors',
          params: { sensors: sensors.join(', ') },
        }
      : { key: 'devices.signals.values.scale_no_reading' },
  );
}
