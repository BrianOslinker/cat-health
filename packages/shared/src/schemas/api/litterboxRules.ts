import { Type, type Static } from '@fastify/type-provider-typebox';
import { LitterboxUseEliminationTypeSchema } from './eliminationType.ts';

const WOBBLE_THRESHOLD_G = { minimum: 0.5, maximum: 100 } as const;
const MERGE_GAP_S = { minimum: 0, maximum: 10 } as const;
const STILL_S = { minimum: 1, maximum: 60 } as const;
const CLOSE_CALL_S = { minimum: 0.5, maximum: 30 } as const;
const LONG_BEFORE_S = { minimum: 1, maximum: 600 } as const;
const MAX_MOVEMENT_G = { minimum: 0.5, maximum: 100 } as const;

/** From this much on, a visit counts as having left waste. */
export const LITTERBOX_WASTE_LEFT_G = 10;

/**
 * Slow sway is measured over the middle `window` of a squat, `edge` in from
 * both ends: the cat still settling, or already getting up.
 */
export const SWAY_SPAN_S = { window: 6, edge: 0.3 } as const;

/** Squats shorter than this are judged by their length alone. */
export const SHORTEST_SWAY_SQUAT_S = SWAY_SPAN_S.window + 2 * SWAY_SPAN_S.edge;

export const CatWeightMethodSchema = Type.Union([
  Type.Literal('steadiest'),
  Type.Literal('average'),
]);
export type CatWeightMethod = Static<typeof CatWeightMethodSchema>;

type Limits = { minimum: number; maximum: number };

const boxRulesSchema = (limits: {
  wobbleThresholdG?: Limits;
  mergeGapS?: Limits;
  stillS?: Limits;
  maxMovementG?: Limits;
}) =>
  Type.Object({
    wobble_threshold_g: Type.Number(limits.wobbleThresholdG),
    merge_gap_s: Type.Number(limits.mergeGapS),
    min_still_s: Type.Number(limits.stillS),
    min_still_with_waste_s: Type.Number(limits.stillS),
    /** Null means no movement limit. */
    max_movement_g: Type.Union([Type.Number(limits.maxMovementG), Type.Null()]),
    cat_weight_method: CatWeightMethodSchema,
  });

export const LitterboxBoxRulesSchema = boxRulesSchema({
  wobbleThresholdG: WOBBLE_THRESHOLD_G,
  mergeGapS: MERGE_GAP_S,
  stillS: STILL_S,
  maxMovementG: MAX_MOVEMENT_G,
});
export type LitterboxBoxRules = Static<typeof LitterboxBoxRulesSchema>;

export const DEFAULT_LITTERBOX_BOX_RULES: LitterboxBoxRules = {
  wobble_threshold_g: 4,
  merge_gap_s: 1.5,
  min_still_s: 8,
  min_still_with_waste_s: 8,
  max_movement_g: null,
  cat_weight_method: 'steadiest',
};

const petRulesSchema = (limits: {
  stillS?: Limits;
  closeCallS?: Limits;
  longBeforeS?: Limits;
}) =>
  Type.Object({
    rule: Type.Union([Type.Literal('wobble'), Type.Literal('duration')]),
    longest_pee_s: Type.Number(limits.stillS),
    /**
     * With the duration rule: the cat's slow sway decides too, and
     * `longest_pee_s` only where a squat is too short to measure it. A field of
     * its own, so an app from before it still reads the row as "duration".
     */
    with_sway: Type.Optional(Type.Boolean()),
    /**
     * With the duration rule: a squat near `longest_pee_s` goes by the time in
     * the box before it. `with_sway` then counts for nothing.
     */
    with_time_before: Type.Optional(Type.Boolean()),
    /**
     * With `with_time_before`: how near `longest_pee_s`, either way. Absent
     * means the shared `CLOSE_CALL_S`.
     */
    close_call_s: Type.Optional(Type.Number(limits.closeCallS)),
    /**
     * With `with_time_before`: a near squat after more than this is a poop.
     * Absent means the shared `LONG_BEFORE_S`.
     */
    long_before_s: Type.Optional(Type.Number(limits.longBeforeS)),
    /** Null inherits the box's value. */
    min_still_s: Type.Union([Type.Number(limits.stillS), Type.Null()]),
    /** Null inherits the box's value. */
    min_still_with_waste_s: Type.Union([
      Type.Number(limits.stillS),
      Type.Null(),
    ]),
  });

export const LitterboxPetRulesSchema = petRulesSchema({
  stillS: STILL_S,
  closeCallS: CLOSE_CALL_S,
  longBeforeS: LONG_BEFORE_S,
});
export type LitterboxPetRules = Static<typeof LitterboxPetRulesSchema>;

export const DEFAULT_LITTERBOX_PET_RULES: LitterboxPetRules = {
  rule: 'wobble',
  longest_pee_s: 10,
  min_still_s: null,
  min_still_with_waste_s: null,
};

/**
 * The rules that produced a verdict, stored with it. No limits on the numbers:
 * they are what was in effect then, whatever may be saved now.
 */
export const LitterboxAnalysisRecordSchema = Type.Object({
  rules_version: Type.Number(),
  box: boxRulesSchema({}),
  /** Null when no cat was matched or chosen. */
  pet: Type.Union([petRulesSchema({}), Type.Null()]),
});
export type LitterboxAnalysisRecord = Static<
  typeof LitterboxAnalysisRecordSchema
>;

export const LitterboxPetRulesEntrySchema = Type.Object({
  pet_id: Type.Number(),
  ...LitterboxPetRulesSchema.properties,
});
export type LitterboxPetRulesEntry = Static<
  typeof LitterboxPetRulesEntrySchema
>;

export const LitterboxRulesDTOSchema = Type.Object({
  box: LitterboxBoxRulesSchema,
  pets: Type.Array(LitterboxPetRulesEntrySchema),
});
export type LitterboxRulesDTO = Static<typeof LitterboxRulesDTOSchema>;

/** One pet's rules, with those of every box that judges by them. */
export const PetLitterboxRulesDTOSchema = Type.Object({
  rules: LitterboxPetRulesSchema,
  boxes: Type.Array(LitterboxBoxRulesSchema),
});
export type PetLitterboxRulesDTO = Static<typeof PetLitterboxRulesDTOSchema>;

export type LitterboxRulesProblem = {
  field: 'min_still_with_waste_s' | 'longest_pee_s' | 'close_call_s';
  pet_id: number | null;
};

/** What is wrong with a problem's field, for the API's refusals. */
export const LITTERBOX_RULES_PROBLEM_TEXT = {
  min_still_with_waste_s: 'min_still_with_waste_s is above min_still_s',
  longest_pee_s: 'longest_pee_s is below min_still_with_waste_s',
  close_call_s: 'close_call_s is not below longest_pee_s',
} as const satisfies Record<LitterboxRulesProblem['field'], string>;

/**
 * The first comparison a rule set breaks, or null when it is consistent. The box
 * is checked first, then each pet in array order. A pet's null minimums stand
 * for the box's values.
 */
export function litterboxRulesProblem(
  rules: LitterboxRulesDTO,
): LitterboxRulesProblem | null {
  const { box } = rules;
  if (box.min_still_with_waste_s > box.min_still_s) {
    return { field: 'min_still_with_waste_s', pet_id: null };
  }

  for (const pet of rules.pets) {
    const field = petRulesProblem(pet, box);
    if (field !== null) return { field, pet_id: pet.pet_id };
  }

  return null;
}

/** The first of a pet's fields that `box` contradicts, or null. */
export function petRulesProblem(
  pet: LitterboxPetRules,
  box: LitterboxBoxRules,
): LitterboxRulesProblem['field'] | null {
  const minStill = pet.min_still_s ?? box.min_still_s;
  const minStillWithWaste =
    pet.min_still_with_waste_s ?? box.min_still_with_waste_s;
  if (minStillWithWaste > minStill) return 'min_still_with_waste_s';
  if (pet.rule === 'duration' && pet.longest_pee_s < minStillWithWaste) {
    return 'longest_pee_s';
  }
  if (
    pet.rule === 'duration' &&
    pet.with_time_before &&
    (pet.close_call_s ?? 0) >= pet.longest_pee_s
  ) {
    return 'close_call_s';
  }
  return null;
}

export const LitterboxRulesPreviewDTOSchema = Type.Object({
  visits: Type.Number(),
  changes: Type.Array(
    Type.Object({
      event_id: Type.Number(),
      timestamp: Type.String(),
      from: Type.Object({
        pet_id: Type.Union([Type.Number(), Type.Null()]),
        elimination_type: LitterboxUseEliminationTypeSchema,
      }),
      to: Type.Object({
        pet_id: Type.Union([Type.Number(), Type.Null()]),
        elimination_type: LitterboxUseEliminationTypeSchema,
      }),
    }),
  ),
  weight_changes: Type.Number(),
  reviewed: Type.Object({
    total: Type.Number(),
    matching: Type.Number(),
  }),
});
export type LitterboxRulesPreviewDTO = Static<
  typeof LitterboxRulesPreviewDTOSchema
>;
