import type { LitterboxBoxRules, LitterboxPetRules } from 'shared';

/**
 * The rules the litter box firmware was tuned to, its fixed values included.
 * The firmware itself no longer has a movement limit.
 */
export const FIRMWARE_BOX_RULES: LitterboxBoxRules = {
  wobble_threshold_g: 4,
  merge_gap_s: 3,
  min_still_s: 7,
  min_still_with_waste_s: 5,
  max_movement_g: 20,
  cat_weight_method: 'average',
};

/** The firmware's rule for its duration cat. */
export const DURATION_CAT_RULES: LitterboxPetRules = {
  rule: 'duration',
  longest_pee_s: 10,
  min_still_s: 5,
  min_still_with_waste_s: 3,
};
