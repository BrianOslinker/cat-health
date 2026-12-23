import { DEVICE_SIGNAL_KEYS, type DeviceSignal } from 'shared';
import {
  countdownSignal,
  measureSignal,
  unknownSignal,
} from '../devices/signalBuilders.ts';

/** What a litter box knows of its own contents; null for what it does not. */
export interface BoxLevels {
  wasteG: number | null;
  /** When this much waste is due for a scoop, if the owner has said. */
  wasteThresholdG?: number;
  litterRemainingKg: number | null;
  /** What the box holds when full, if the owner has said. */
  litterFullKg: number | null;
  /** The box's own percentage; divided here when it sends none. */
  litterLevelPercent: number | null;
  /** `not_yet` for a box that keeps count but has seen no deep clean. */
  deepClean:
    | { daysRemaining: number; intervalDays?: number }
    | 'not_yet'
    | null;
  visitsSinceClean: number | null;
}

/**
 * A capacity is an answer only while it is positive. An ESPHome number nobody
 * has typed into publishes its protobuf default, so an unset full-litter
 * weight arrives as a perfectly finite 0 — which is a placeholder, not a box
 * that holds nothing.
 */
export const capacity = (value: number | null | undefined): number | null =>
  typeof value === 'number' && value > 0 ? value : null;

/**
 * The card's rows for a litter box, however it reaches the app.
 *
 * The box reports total waste but not how it accumulated. The pip display
 * and the deposit count are attached later from the event log, by
 * `getDepositsSinceScoop`.
 */
export function boxLevelSignals(levels: BoxLevels): DeviceSignal[] {
  const signals: DeviceSignal[] = [];

  const { wasteG, wasteThresholdG } = levels;
  if (wasteG !== null) {
    signals.push(
      measureSignal(
        { key: DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP, icon: 'waste' },
        Math.round(wasteG),
        {
          unit: 'g',
          severity: wasteThresholdG
            ? { kind: 'ratio', value: wasteG / wasteThresholdG }
            : undefined,
        },
      ),
    );
  }

  /*
   * Kilograms alone say nothing: 1.5 kg is a comfortable load in a shallow
   * box and nearly bare in a deep one. Only the owner knows which, and they
   * say so by typing a full weight into the box. Until they do, the card has
   * no litter row at all — a bar drawn against a guessed capacity, and an
   * urgency band read off it, would both be inventions, and the row would
   * hold the gauge against the counters that are actually anchored.
   */
  const { litterRemainingKg, litterFullKg } = levels;
  if (litterRemainingKg !== null && litterFullKg !== null) {
    /* Composite, as the waste row is: the value is the weight, since that is
     * what a bag of litter is sold and refilled in, while the bar and the
     * urgency band read the percentage the box derives from its own
     * capacity. Firmware that reports no percentage still gets both, divided
     * here. */
    const percent =
      levels.litterLevelPercent ?? (litterRemainingKg / litterFullKg) * 100;
    signals.push(
      measureSignal(
        { key: DEVICE_SIGNAL_KEYS.LITTER_REMAINING, icon: 'litter' },
        litterRemainingKg,
        {
          unit: 'kg',
          decimals: 1,
          fill: percent / 100,
          percent,
          severity: { kind: 'percent', value: percent },
        },
      ),
    );
  }

  /* The interval gives the countdown a bar to be drawn against. */
  const { deepClean } = levels;
  if (deepClean && deepClean !== 'not_yet') {
    signals.push(
      countdownSignal(
        { key: DEVICE_SIGNAL_KEYS.DEEP_CLEAN, icon: 'clean' },
        deepClean.daysRemaining,
        deepClean.intervalDays,
      ),
    );
  }

  if (levels.visitsSinceClean !== null) {
    signals.push(
      measureSignal(
        { key: DEVICE_SIGNAL_KEYS.VISITS_SINCE_CLEAN, icon: 'scoop' },
        levels.visitsSinceClean,
      ),
    );
  }

  /* Last, so that on a card it gives way to every reading there is. */
  if (deepClean === 'not_yet') {
    signals.push(
      unknownSignal(
        { key: DEVICE_SIGNAL_KEYS.DEEP_CLEAN, icon: 'clean' },
        'devices.signals.values.none_recorded',
      ),
    );
  }

  return signals;
}
