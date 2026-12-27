import {
  LitterboxBoxRulesSchema,
  LitterboxPetRulesSchema,
  litterboxRulesProblem,
  petRulesProblem,
  type CatWeightMethod,
  type LitterboxBoxRules,
  type LitterboxPetRules,
  type LitterboxPetRulesEntry,
  type PetLitterboxRulesDTO,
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

export interface BoxValues {
  wobble_threshold_g: string;
  merge_gap_s: string;
  min_still_s: string;
  min_still_with_waste_s: string;
  max_movement_g: string;
  cat_weight_method: CatWeightMethod;
}

/** The saved rule and its `with_sway`, as the one choice the page offers. */
export type RuleChoice = LitterboxPetRules['rule'] | 'duration_sway';

export interface PetValues {
  rule: RuleChoice;
  longest_pee_s: string;
  min_still_s: string;
  min_still_with_waste_s: string;
}

export interface RulesDraft<V extends BoxValues | PetValues> {
  values: V;
  /** Number fields holding text their input cannot report. */
  unreadable: LitterboxRuleField[];
}

export type LitterboxFieldError =
  | { kind: 'range'; minimum: number; maximum: number }
  | { kind: 'waste_above_still' | 'pee_below_waste' }
  /** The field is empty, and a box's value for it exceeds `maximum`. */
  | { kind: 'inherited_too_long'; maximum: number }
  | { kind: 'clashes_with_pet'; pet_id: number };

export type LitterboxFieldErrors = Map<LitterboxRuleField, LitterboxFieldError>;

export interface ReadRules<R> {
  rules: R | null;
  errors: LitterboxFieldErrors;
}

const toText = (value: number | null) => (value === null ? '' : String(value));

export const ruleChoice = (rules: LitterboxPetRules): RuleChoice =>
  rules.rule === 'duration' && rules.with_sway ? 'duration_sway' : rules.rule;

export function boxValues(box: LitterboxBoxRules): BoxValues {
  return {
    wobble_threshold_g: toText(box.wobble_threshold_g),
    merge_gap_s: toText(box.merge_gap_s),
    min_still_s: toText(box.min_still_s),
    min_still_with_waste_s: toText(box.min_still_with_waste_s),
    max_movement_g: toText(box.max_movement_g),
    cat_weight_method: box.cat_weight_method,
  };
}

export function petValues(rules: LitterboxPetRules): PetValues {
  return {
    rule: ruleChoice(rules),
    longest_pee_s: toText(rules.longest_pee_s),
    min_still_s: toText(rules.min_still_s),
    min_still_with_waste_s: toText(rules.min_still_with_waste_s),
  };
}

/**
 * A draft moved from the values it was edited against onto newer ones: edited
 * and unreadable fields stay, the rest comes from `next`. A "longest pee" the
 * newer rule hides takes its value from `next` too, since nobody can see or
 * mend what was typed there.
 */
export function rebaseDraft<V extends BoxValues | PetValues>(
  base: V,
  draft: RulesDraft<V>,
  next: V,
): RulesDraft<V> {
  const values = { ...next };
  for (const key in values) {
    if (draft.values[key] !== base[key]) values[key] = draft.values[key];
  }
  const hidesPee = 'rule' in values && values.rule === 'wobble';
  const unreadable = draft.unreadable.filter(
    (field) => !(hidesPee && field === 'longest_pee_s'),
  );
  return {
    values: {
      ...values,
      ...(hidesPee && 'longest_pee_s' in next
        ? { longest_pee_s: next.longest_pee_s }
        : {}),
      /* An unreadable field reports '', which passes for unedited above. */
      ...Object.fromEntries(unreadable.map((field) => [field, ''])),
    },
    unreadable,
  };
}

const inRange = (text: string, field: LitterboxRuleField) => {
  const value = Number(text);
  const { minimum, maximum } = LITTERBOX_FIELD_LIMITS[field];
  return text !== '' && value >= minimum && value <= maximum ? value : null;
};

/** Reads number fields, noting in `errors` those that spell none. */
function fieldReader(unreadable: readonly LitterboxRuleField[]) {
  const errors: LitterboxFieldErrors = new Map();
  const required = (text: string, field: LitterboxRuleField) => {
    const value = inRange(text, field);
    if (value === null) {
      errors.set(field, { kind: 'range', ...LITTERBOX_FIELD_LIMITS[field] });
    }
    return value ?? 0;
  };
  const optional = (text: string, field: LitterboxRuleField) =>
    text === '' && !unreadable.includes(field) ? null : required(text, field);
  return { errors, required, optional };
}

/**
 * The box rules the draft spells, or the fields that stop it spelling any. The
 * pets' saved rules must fit the box's values, which their empty times take.
 */
export function readBoxDraft(
  { values, unreadable }: RulesDraft<BoxValues>,
  pets: LitterboxPetRulesEntry[],
): ReadRules<LitterboxBoxRules> {
  const { errors, required, optional } = fieldReader(unreadable);
  const box: LitterboxBoxRules = {
    wobble_threshold_g: required(
      values.wobble_threshold_g,
      'wobble_threshold_g',
    ),
    merge_gap_s: required(values.merge_gap_s, 'merge_gap_s'),
    min_still_s: required(values.min_still_s, 'min_still_s'),
    min_still_with_waste_s: required(
      values.min_still_with_waste_s,
      'min_still_with_waste_s',
    ),
    max_movement_g: optional(values.max_movement_g, 'max_movement_g'),
    cat_weight_method: values.cat_weight_method,
  };
  if (errors.size > 0) return { rules: null, errors };

  const problem = litterboxRulesProblem({ box, pets });
  if (problem === null) return { rules: box, errors };

  if (problem.pet_id === null) {
    errors.set('min_still_with_waste_s', { kind: 'waste_above_still' });
  } else {
    const pet = pets.find(({ pet_id }) => pet_id === problem.pet_id);
    /* Where the pet has a waste minimum of its own, the box's other is at odds. */
    errors.set(
      pet?.min_still_with_waste_s == null
        ? 'min_still_with_waste_s'
        : 'min_still_s',
      { kind: 'clashes_with_pet', pet_id: problem.pet_id },
    );
  }
  return { rules: null, errors };
}

/**
 * The pet's rules the draft spells, or the fields that stop it spelling any:
 * they must fit every box. A hidden "longest pee" that cannot be read keeps its
 * saved value.
 */
export function readPetDraft(
  { values, unreadable }: RulesDraft<PetValues>,
  saved: PetLitterboxRulesDTO,
): ReadRules<LitterboxPetRules> {
  const { errors, required, optional } = fieldReader(unreadable);
  const rules: LitterboxPetRules = {
    rule: values.rule === 'wobble' ? 'wobble' : 'duration',
    ...(values.rule === 'duration_sway' ? { with_sway: true } : {}),
    longest_pee_s:
      values.rule === 'wobble'
        ? (inRange(values.longest_pee_s, 'longest_pee_s') ??
          saved.rules.longest_pee_s)
        : required(values.longest_pee_s, 'longest_pee_s'),
    min_still_s: optional(values.min_still_s, 'min_still_s'),
    min_still_with_waste_s: optional(
      values.min_still_with_waste_s,
      'min_still_with_waste_s',
    ),
  };
  if (errors.size > 0) return { rules: null, errors };

  const field = saved.boxes
    .map((box) => petRulesProblem(rules, box))
    .find((problem) => problem !== null);
  if (!field) return { rules, errors };

  if (field === 'longest_pee_s') {
    errors.set(field, { kind: 'pee_below_waste' });
  } else if (
    rules.min_still_with_waste_s === null &&
    rules.min_still_s !== null
  ) {
    errors.set(field, {
      kind: 'inherited_too_long',
      maximum: rules.min_still_s,
    });
  } else {
    errors.set(field, { kind: 'waste_above_still' });
  }
  return { rules: null, errors };
}
