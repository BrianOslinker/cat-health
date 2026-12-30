import { type Static, Type } from '@fastify/type-provider-typebox';

import {
  BOX_CAT_SLOTS,
  type BoxCatWeightKey,
  catWeightKey,
  forEachCat,
} from './boxCats.ts';

const Timestamp = Type.String({ format: 'date-time' });

/** What a box takes for the weight of any cat. */
export const CAT_WEIGHT_LIMITS = { min: 1, max: 20, step: 0.01 } as const;

/** The settings of a sleeping box the app can change, within the box's limits. */
export const BOX_SETTING_LIMITS = {
  litter_full_kg: { min: 0.1, max: 20, step: 0.1 },
  deep_clean_days: { min: 7, max: 30, step: 1 },
  ...forEachCat(catWeightKey, CAT_WEIGHT_LIMITS),
  /** The empty box with its lid. */
  box_g: { min: 500, max: 5000, step: 1 },
  /** 0 for a box without one. */
  lid_g: { min: 0, max: 2000, step: 1 },
} as const;
export type BoxSettingKey = keyof typeof BOX_SETTING_LIMITS;

const limitsOf = (key: BoxSettingKey) => ({
  minimum: BOX_SETTING_LIMITS[key].min,
  maximum: BOX_SETTING_LIMITS[key].max,
});

const catWeight = Type.Number({
  minimum: CAT_WEIGHT_LIMITS.min,
  maximum: CAT_WEIGHT_LIMITS.max,
});

/** New values for some of the settings. */
export const BoxSettingValuesSchema = Type.Partial(
  Type.Object({
    litter_full_kg: Type.Number(limitsOf('litter_full_kg')),
    deep_clean_days: Type.Integer(limitsOf('deep_clean_days')),
    ...forEachCat(catWeightKey, catWeight),
    box_g: Type.Number(limitsOf('box_g')),
    lid_g: Type.Number(limitsOf('lid_g')),
    auto_box_weight: Type.Boolean(),
    auto_full_litter: Type.Boolean(),
  }),
);
export type BoxSettingValues = Static<typeof BoxSettingValuesSchema>;

/** A clean the box did not notice by itself. */
export const BoxCleanSchema = Type.Union([
  Type.Literal('scoop'),
  Type.Literal('deep_clean'),
]);
export type BoxClean = Static<typeof BoxCleanSchema>;

/** How something asked of a sleeping box stands. */
export const BoxOrderStateSchema = Type.Union([
  Type.Literal('waiting'),
  /** The box has checked in since without taking it. It still waits. */
  Type.Literal('not_taken'),
  Type.Literal('applied'),
  Type.Literal('refused'),
  /** Something happened in the box first, so the clean no longer fits. */
  Type.Literal('changed'),
]);
export type BoxOrderState = Static<typeof BoxOrderStateSchema>;

const orderFields = {
  state: BoxOrderStateSchema,
  /** When it was asked for, or when the box answered. */
  at: Timestamp,
};

/** A box's `live` message. */
export const BoxLiveReadingSchema = Type.Object({
  /** All that stands on the scale. */
  kg: Type.Union([Type.Number(), Type.Null()]),
  /** The litter in it; null unless the box is at rest with its lid on. */
  litter_kg: Type.Union([Type.Number(), Type.Null()]),
  /** Weight above the box's current tare, in grams. */
  tared_g: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  /** Said only by a box that never sleeps. */
  cat_inside: Type.Optional(Type.Boolean()),
  /** As `box_state` in its check-in. */
  box_state: Type.Optional(Type.String()),
});
export type BoxLiveReading = Static<typeof BoxLiveReadingSchema>;

export const BoxOrdersSchema = Type.Object({
  /** What the box keeps now, or null while it has not said. */
  current: Type.Object({
    litter_full_kg: Type.Union([Type.Number(), Type.Null()]),
    deep_clean_days: Type.Union([Type.Number(), Type.Null()]),
    box_g: Type.Union([Type.Number(), Type.Null()]),
    lid_g: Type.Union([Type.Number(), Type.Null()]),
    /** What the empty box weighed at its last deep clean, if the box says. */
    measured_box_g: Type.Union([Type.Number(), Type.Null()]),
    /** Whether deep cleans update Empty Box Weight automatically; null if unsupported. */
    auto_box_weight: Type.Union([Type.Boolean(), Type.Null()]),
    /** Whether refills past full raise Full Litter Weight automatically; null if unsupported. */
    auto_full_litter: Type.Union([Type.Boolean(), Type.Null()]),
    /** All that stood on the scale at the last check-in. */
    scale_kg: Type.Union([Type.Number(), Type.Null()]),
  }),
  /** What the box says now: always, or while the app keeps it awake. */
  live: Type.Union([BoxLiveReadingSchema, Type.Null()]),
  /** The box counts no waste and no visits, so there is no scoop to tell of. */
  isAtZero: Type.Boolean(),
  /** The cats the box knows, each with the setting that holds its weight. */
  cats: Type.Array(
    Type.Object({
      key: Type.Unsafe<BoxCatWeightKey>(
        Type.Union(
          BOX_CAT_SLOTS.map((slot) => Type.Literal(catWeightKey(slot))),
        ),
      ),
      name: Type.String(),
      kg: Type.Union([Type.Number(), Type.Null()]),
    }),
  ),
  settings: Type.Union([
    Type.Object({ ...orderFields, values: BoxSettingValuesSchema }),
    Type.Null(),
  ]),
  clean: Type.Union([
    Type.Object({ ...orderFields, what: BoxCleanSchema }),
    Type.Null(),
  ]),
  /** When a sleeping box is due, or null while it is up or late. */
  nextCheckIn: Type.Union([Timestamp, Type.Null()]),
  /** The box is asleep past the time it was due. */
  isLate: Type.Boolean(),
  /** A box that never sleeps: it is there now, or it is offline. */
  isAlwaysOn: Type.Boolean(),
  hasCalibrationPage: Type.Boolean(),
  /** The pages the box serves itself, or null while they can't be reached. */
  webPage: Type.Union([Type.String(), Type.Null()]),
});
export type BoxOrdersDTO = Static<typeof BoxOrdersSchema>;

/** Null takes a waiting change back. A setting left out stays as it stands. */
export const PatchBoxSettingsBodySchema = Type.Partial(
  Type.Object({
    litter_full_kg: Type.Union([
      Type.Number(limitsOf('litter_full_kg')),
      Type.Null(),
    ]),
    deep_clean_days: Type.Union([
      Type.Integer(limitsOf('deep_clean_days')),
      Type.Null(),
    ]),
    ...forEachCat(catWeightKey, Type.Union([catWeight, Type.Null()])),
    box_g: Type.Union([Type.Number(limitsOf('box_g')), Type.Null()]),
    lid_g: Type.Union([Type.Number(limitsOf('lid_g')), Type.Null()]),
    auto_box_weight: Type.Union([Type.Boolean(), Type.Null()]),
    auto_full_litter: Type.Union([Type.Boolean(), Type.Null()]),
  }),
  { additionalProperties: false, minProperties: 1 },
);
export type PatchBoxSettingsBodyDTO = Static<typeof PatchBoxSettingsBodySchema>;

/** Null takes a waiting clean back. */
export const PutBoxCleanBodySchema = Type.Object({
  what: Type.Union([BoxCleanSchema, Type.Null()]),
});
export type PutBoxCleanBodyDTO = Static<typeof PutBoxCleanBodySchema>;
