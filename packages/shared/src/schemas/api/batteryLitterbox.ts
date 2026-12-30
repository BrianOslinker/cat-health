import {
  type Static,
  type TSchema,
  Type,
} from '@fastify/type-provider-typebox';
import { parseWithSchema } from '../runtimeSchema.ts';
import { catNameKey, catWeightKey, forEachCat } from './boxCats.ts';
import { isValidMqttTopicPrefix, MQTT_HUB_NODE } from './mqtt.ts';

const orNull = <S extends TSchema>(schema: S) =>
  Type.Union([schema, Type.Null()]);

/**
 * What a litter box says of itself, as JSON on `<prefix>/<node>/stats`,
 * retained: each time it wakes, or every few minutes for one that never sleeps.
 * The box sends more than this, and fields
 * it adds later are ignored.
 */
export const BoxCheckInSchema = Type.Object({
  /** Tells a litter box from anything else that publishes `stats`. */
  kind: Type.Literal('litterbox'),
  /** Unix seconds on the box's clock, or null while it is not set. */
  at: orNull(Type.Integer({ minimum: 0 })),
  /** Seconds between check-ins; a week is far past what a box can be set to. */
  heartbeat_s: Type.Number({ exclusiveMinimum: 0, maximum: 7 * 86_400 }),
  /** Visits the broker has not confirmed yet. */
  pending: orNull(Type.Integer()),
  /** The firmware's ESPHome node name. */
  project: Type.String(),
  /** ESP-IDF chip id; 9 is the ESP32-S3. */
  chip: orNull(Type.Integer()),
  /** Bytes an update may take. */
  slot: orNull(Type.Integer()),
  /** First 8 hex characters of the running build's ELF SHA-256. */
  fw: Type.String(),
  /**
   * The last update notice the box read, and what came of it. Result and
   * reason are open words: a check-in that names one this app does not know
   * is still a check-in.
   */
  ota_send: orNull(Type.String()),
  ota_result: orNull(Type.String()),
  ota_reason: orNull(Type.String()),
  battery_v: Type.Optional(orNull(Type.Number())),
  battery_pct: Type.Optional(orNull(Type.Number())),
  /** The gauge's own % an hour, in steps of 0.2; above zero is charging. */
  battery_rate: Type.Optional(orNull(Type.Number())),
  /** Wi-Fi strength in dBm. */
  rssi: Type.Optional(orNull(Type.Number())),
  /** Wake totals, kept with each battery reading. */
  checks: Type.Optional(orNull(Type.Number())),
  visit_wakes: Type.Optional(orNull(Type.Number())),
  false_wakes: Type.Optional(orNull(Type.Number())),
  /** Of the checks, those with no usable scale reading. */
  timeouts: Type.Optional(orNull(Type.Number())),
  /**
   * The sensors that did not answer at the last of those, a bit each, or 0
   * when all did. It is not cleared when they answer again.
   */
  missing_cells_mask: Type.Optional(orNull(Type.Integer())),
  full_awake_s: Type.Optional(orNull(Type.Number())),
  /** Why the box is up: `maintenance` is the one that keeps it up. */
  mode: Type.Optional(orNull(Type.String())),
  /**
   * Where the scale stands, in grams: at the checks while asleep, when it last
   * went to sleep, and the difference the cold makes, as the box has learned it.
   */
  base_g: Type.Optional(orNull(Type.Number())),
  warm_g: Type.Optional(orNull(Type.Number())),
  cold_offset_g: Type.Optional(orNull(Type.Number())),
  /** What is in the box. Firmware before 23 December 2026 sends none of it. */
  waste_g: Type.Optional(orNull(Type.Number())),
  litter_kg: Type.Optional(orNull(Type.Number())),
  /** The box's Full Litter Weight. */
  litter_full_kg: Type.Optional(orNull(Type.Number())),
  visits_since_clean: Type.Optional(orNull(Type.Number())),
  /** Unix seconds; null until the box has seen a deep clean. */
  deep_clean_due: Type.Optional(orNull(Type.Number())),
  /** Days between deep cleans. */
  deep_clean_days: Type.Optional(orNull(Type.Number())),
  /** The cats by name, and what the box takes them to weigh. */
  ...forEachCat(catNameKey, Type.Optional(orNull(Type.String()))),
  ...forEachCat(catWeightKey, Type.Optional(orNull(Type.Number()))),
  /** All that stood on the scale. */
  scale_kg: Type.Optional(orNull(Type.Number())),
  /** Its Empty Box Weight, null while not set, and Lid Weight, 0 for no lid. */
  box_g: Type.Optional(orNull(Type.Number())),
  lid_g: Type.Optional(orNull(Type.Number())),
  /**
   * The last orders the box dealt with, and what came of them. Absent from
   * firmware that takes none. Results are open words, as `ota_result` is.
   */
  set_id: Type.Optional(orNull(Type.String())),
  set_result: Type.Optional(orNull(Type.String())),
  clean_id: Type.Optional(orNull(Type.String())),
  clean_result: Type.Optional(orNull(Type.String())),
  /** Recent visits wobbled more than a cat can cause. */
  base_unstable: Type.Optional(orNull(Type.Boolean())),
  /** What the empty box weighed when it last came back from a deep clean. */
  measured_box_g: Type.Optional(orNull(Type.Number())),
  /** How much the scale wobbled during the last visit long enough to say. */
  wobble_g: Type.Optional(orNull(Type.Number())),
  /** Litter poured in the last top-up or deep clean. */
  litter_added_g: Type.Optional(orNull(Type.Number())),
  /** Whether deep cleans update Empty Box Weight automatically. */
  auto_box_weight: Type.Optional(orNull(Type.Boolean())),
  /** Whether refills past full raise Full Litter Weight automatically. */
  auto_full_litter: Type.Optional(orNull(Type.Boolean())),
  /** The processor's own temperature in °C, some way above the room's. */
  chip_temp_c: Type.Optional(orNull(Type.Number())),
  /** `mains` for a box that never sleeps; a battery box leaves it out. */
  power: Type.Optional(Type.String()),
  /**
   * Shared box/scale/device fields (currently sent by the mains box; the
   * battery box will send them too once it moves onto the shared check-in).
   * Its scale gives no usable readings.
   */
  scale_problem: Type.Optional(orNull(Type.Boolean())),
  /** Where the box stands: `normal`, `lifted`, `off` or `empty`. */
  box_state: Type.Optional(orNull(Type.String())),
  /** How far the empty scale has moved from its zero. */
  zero_drift_g: Type.Optional(orNull(Type.Number())),
  /** Unix seconds. */
  calibrated_at: Type.Optional(orNull(Type.Number())),
  /** Seconds since boot; on a sleeping box, since wake. */
  uptime_s: Type.Optional(orNull(Type.Number())),
  reset_reason: Type.Optional(orNull(Type.String())),
  /** Whether it serves a page to calibrate its scale on. */
  cal_page: Type.Optional(orNull(Type.Boolean())),
});
export type BoxCheckIn = Static<typeof BoxCheckInSchema>;

/** The `config` of a litter box registered on an `mqtt` account. */
export const MqttLitterboxConfigSchema = Type.Object({
  /** The topic level under the account's prefix the box publishes on. */
  node: Type.String({ minLength: 1 }),
  /** Set for a box that never sleeps; one without it runs on a battery. */
  power: Type.Optional(Type.Literal('mains')),
  /** Grams of waste that mean the box needs emptying. */
  wasteThresholdG: Type.Optional(Type.Number({ minimum: 1 })),
});
export type MqttLitterboxConfig = Static<typeof MqttLitterboxConfigSchema>;

/**
 * How the app reaches one of our own litter boxes: over ESPHome's connection,
 * over a broker when the box wakes, or over a broker all the time.
 */
export type BoxKind = 'direct' | 'sleeping' | 'connected';

/** Null for a box that is not one of ours. */
export function boxKind({
  provider,
  config,
}: {
  provider: string;
  config: unknown;
}): BoxKind | null {
  if (provider === 'esphome') return 'direct';
  if (provider !== 'mqtt') return null;
  const power = parseWithSchema(MqttLitterboxConfigSchema, config)?.power;
  return power === 'mains' ? 'connected' : 'sleeping';
}

/** One plain topic level, under the rules of a prefix, and not the app's own. */
export function isValidMqttNode(node: string): boolean {
  return (
    isValidMqttTopicPrefix(`x/${node}`) &&
    !node.includes('/') &&
    node !== MQTT_HUB_NODE
  );
}
