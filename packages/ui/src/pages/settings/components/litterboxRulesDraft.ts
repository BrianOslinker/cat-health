import {
  LitterboxBoxRulesSchema,
  LitterboxPetRulesSchema,
  litterboxRulesProblem,
  type CatWeightMethod,
  type LitterboxPetRules,
  type LitterboxRulesDTO,
} from 'shared';

const BOX = LitterboxBoxRulesSchema.properties;

function limitsOf(schema: object) {
  return {
    minimum:
      'minimum' in schema && typeof schema.minimum === 'number'
        ? schema.minimum
        : -Infinity,
    maximum:
      'maximum' in schema && typeof schema.maximum === 'number'
        ? schema.maximum
        : Infinity,
  };
}

/** The range of each number field, as the API's schemas declare it. */
export const LITTERBOX_FIELD_LIMITS = {
  wobble_threshold_g: limitsOf(BOX.wobble_threshold_g),
  merge_gap_s: limitsOf(BOX.merge_gap_s),
  min_still_s: limitsOf(BOX.min_still_s),
  min_still_with_waste_s: limitsOf(BOX.min_still_with_waste_s),
  max_movement_g: limitsOf(BOX.max_movement_g.anyOf[0]),
  longest_pee_s: limitsOf(LitterboxPetRulesSchema.properties.longest_pee_s),
};

export type LitterboxRuleField = keyof typeof LITTERBOX_FIELD_LIMITS;

export interface BoxDraft {
  wobble_threshold_g: string;
  merge_gap_s: string;
  min_still_s: string;
  min_still_with_waste_s: string;
  max_movement_g: string;
  cat_weight_method: CatWeightMethod;
}

/** The saved rule and its `with_sway`, as the one choice the page offers. */
export type RuleChoice = LitterboxPetRules['rule'] | 'duration_sway';

export interface PetDraft {
  pet_id: number;
  rule: RuleChoice;
  longest_pee_s: string;
  min_still_s: string;
  min_still_with_waste_s: string;
}

export interface LitterboxRulesDraft {
  box: BoxDraft;
  pets: PetDraft[];
  /** Keys of number fields holding text their input cannot report. */
  unreadable: string[];
}

export type LitterboxFieldError =
  | { kind: 'range'; minimum: number; maximum: number }
  | { kind: 'waste_above_still' | 'pee_below_waste' };

export function fieldKey(
  petId: number | null,
  field: LitterboxRuleField,
): string {
  return `${petId ?? 'box'}.${field}`;
}

const toText = (value: number | null) => (value === null ? '' : String(value));

export function draftFromRules(rules: LitterboxRulesDTO): LitterboxRulesDraft {
  const { box } = rules;
  return {
    box: {
      wobble_threshold_g: toText(box.wobble_threshold_g),
      merge_gap_s: toText(box.merge_gap_s),
      min_still_s: toText(box.min_still_s),
      min_still_with_waste_s: toText(box.min_still_with_waste_s),
      max_movement_g: toText(box.max_movement_g),
      cat_weight_method: box.cat_weight_method,
    },
    pets: rules.pets.map((pet) => ({
      pet_id: pet.pet_id,
      rule:
        pet.rule === 'duration' && pet.with_sway ? 'duration_sway' : pet.rule,
      longest_pee_s: toText(pet.longest_pee_s),
      min_still_s: toText(pet.min_still_s),
      min_still_with_waste_s: toText(pet.min_still_with_waste_s),
    })),
    unreadable: [],
  };
}

/** `next`, except for the fields that `draft` changed from `base`. */
function keepEdits<T extends object>(base: T, draft: T, next: T): T {
  const merged = { ...next };
  for (const key in merged) {
    if (draft[key] !== base[key]) merged[key] = draft[key];
  }
  return merged;
}

/**
 * A draft moved from the rules it was edited against onto newer ones: edited
 * and unreadable fields stay, the rest and the list of pets come from `next`.
 * A "longest pee" the newer rule hides takes its value from `next` too, since
 * nobody can see or mend what was typed there.
 */
export function rebaseDraft(
  base: LitterboxRulesDraft,
  draft: LitterboxRulesDraft,
  next: LitterboxRulesDraft,
): LitterboxRulesDraft {
  const rebased: LitterboxRulesDraft = {
    box: keepEdits(base.box, draft.box, next.box),
    pets: next.pets.map((pet) => {
      const was = base.pets.find((p) => p.pet_id === pet.pet_id);
      const now = draft.pets.find((p) => p.pet_id === pet.pet_id);
      return was && now ? keepEdits(was, now, pet) : pet;
    }),
    unreadable: draft.unreadable,
  };
  const hidden = new Set(
    rebased.pets
      .filter((pet) => pet.rule === 'wobble')
      .map((pet) => fieldKey(pet.pet_id, 'longest_pee_s')),
  );
  const unreadable = draft.unreadable.filter(
    (key) =>
      !hidden.has(key) &&
      (key.startsWith('box.') ||
        next.pets.some((pet) => key.startsWith(`${pet.pet_id}.`))),
  );
  /* An unreadable field reports '', which `keepEdits` can take for unedited. */
  const blank = <T extends object>(petId: number | null, fields: T): T => ({
    ...fields,
    ...Object.fromEntries(
      Object.keys(fields)
        .filter((field) => unreadable.includes(`${petId ?? 'box'}.${field}`))
        .map((field) => [field, '']),
    ),
  });
  return {
    box: blank(null, rebased.box),
    pets: rebased.pets.map((pet) => {
      const saved = next.pets.find((p) => p.pet_id === pet.pet_id);
      return blank(
        pet.pet_id,
        saved && hidden.has(fieldKey(pet.pet_id, 'longest_pee_s'))
          ? { ...pet, longest_pee_s: saved.longest_pee_s }
          : pet,
      );
    }),
    unreadable,
  };
}

/**
 * The rules the draft spells, or the fields that stop it spelling any. A hidden
 * "longest pee" that cannot be read keeps its saved value.
 */
export function readDraft(
  draft: LitterboxRulesDraft,
  saved: LitterboxRulesDTO,
): {
  rules: LitterboxRulesDTO | null;
  errors: Map<string, LitterboxFieldError>;
} {
  const errors = new Map<string, LitterboxFieldError>();

  const parse = (text: string, field: LitterboxRuleField) => {
    const value = Number(text);
    const { minimum, maximum } = LITTERBOX_FIELD_LIMITS[field];
    const inRange = text !== '' && value >= minimum && value <= maximum;
    return inRange ? value : null;
  };
  const reject = (petId: number | null, field: LitterboxRuleField) => {
    const { minimum, maximum } = LITTERBOX_FIELD_LIMITS[field];
    errors.set(fieldKey(petId, field), { kind: 'range', minimum, maximum });
  };
  const required = (
    text: string,
    petId: number | null,
    field: LitterboxRuleField,
  ) => {
    const value = parse(text, field);
    if (value === null) reject(petId, field);
    return value ?? 0;
  };
  const optional = (
    text: string,
    petId: number | null,
    field: LitterboxRuleField,
  ) =>
    text === '' && !draft.unreadable.includes(fieldKey(petId, field))
      ? null
      : required(text, petId, field);

  const { box } = draft;
  const rules: LitterboxRulesDTO = {
    box: {
      wobble_threshold_g: required(
        box.wobble_threshold_g,
        null,
        'wobble_threshold_g',
      ),
      merge_gap_s: required(box.merge_gap_s, null, 'merge_gap_s'),
      min_still_s: required(box.min_still_s, null, 'min_still_s'),
      min_still_with_waste_s: required(
        box.min_still_with_waste_s,
        null,
        'min_still_with_waste_s',
      ),
      max_movement_g: optional(box.max_movement_g, null, 'max_movement_g'),
      cat_weight_method: box.cat_weight_method,
    },
    pets: draft.pets.map((pet) => {
      const savedPet = saved.pets.find((p) => p.pet_id === pet.pet_id);
      const hiddenPee =
        parse(pet.longest_pee_s, 'longest_pee_s') ?? savedPet?.longest_pee_s;
      return {
        pet_id: pet.pet_id,
        rule: pet.rule === 'duration_sway' ? 'duration' : pet.rule,
        ...(pet.rule === 'duration_sway' ? { with_sway: true } : {}),
        longest_pee_s:
          pet.rule === 'wobble' && hiddenPee !== undefined
            ? hiddenPee
            : required(pet.longest_pee_s, pet.pet_id, 'longest_pee_s'),
        min_still_s: optional(pet.min_still_s, pet.pet_id, 'min_still_s'),
        min_still_with_waste_s: optional(
          pet.min_still_with_waste_s,
          pet.pet_id,
          'min_still_with_waste_s',
        ),
      };
    }),
  };

  if (errors.size > 0) return { rules: null, errors };

  const problem = litterboxRulesProblem(rules);
  if (problem === null) return { rules, errors };

  errors.set(fieldKey(problem.pet_id, problem.field), {
    kind:
      problem.field === 'longest_pee_s'
        ? 'pee_below_waste'
        : 'waste_above_still',
  });
  return { rules: null, errors };
}
