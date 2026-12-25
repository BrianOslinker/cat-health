import { DEVICE_SIGNAL_KEYS } from 'shared';
import type { TranslationKey } from '@/lib/translationKey';
import { isOverfull, type RankedSignal } from './deviceSignalRanking.ts';

/** Readings whose own name does not say what is wrong with them. */
const ATTENTION_LABELS: ReadonlyMap<string, TranslationKey> = new Map([
  [DEVICE_SIGNAL_KEYS.LITTER_REMAINING, 'devices.signals.due.litter_remaining'],
  [DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP, 'devices.signals.due.waste'],
  [DEVICE_SIGNAL_KEYS.DEEP_CLEAN, 'devices.signals.due.deep_clean'],
  [DEVICE_SIGNAL_KEYS.BATTERY, 'devices.signals.due.battery'],
  [DEVICE_SIGNAL_KEYS.WATER_LEVEL, 'devices.signals.due.water_level'],
  [DEVICE_SIGNAL_KEYS.FEEDER_FILL, 'devices.signals.due.feeder_fill'],
]);

/** A reading's name, or what is wrong with it once it calls for attention. */
export function signalLabelKey({ signal, tone }: RankedSignal): TranslationKey {
  if (tone === 'calm') return signal.label_key;
  if (isOverfull(signal)) return 'devices.signals.due.litter_overfull';
  return ATTENTION_LABELS.get(signal.key) ?? signal.label_key;
}
