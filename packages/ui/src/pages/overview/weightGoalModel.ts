/** How far a weight is from the goal, as the card says it. */
export type GoalDistance =
  | { kind: 'at_goal' }
  | { kind: 'above' | 'below' | 'well_below'; grams: number };

/** Below her goal by more than this share of it, the card suggests asking a vet. */
const WELL_BELOW_SHARE = 0.05;

/** The bar spans the goal plus and minus this share of it. */
const BAR_SPAN_SHARE = 0.15;

/** Grams to the 10 g that a weight in kg to two decimals shows, so differences add up on screen. */
export function toShownGrams(grams: number): number {
  return Math.round(grams / 10) * 10;
}

/** `atGoal` is the server's word, since it depends on the days before. */
export function goalDistance(
  weightG: number,
  goalG: number,
  atGoal: boolean,
): GoalDistance {
  if (atGoal) return { kind: 'at_goal' };
  const difference = toShownGrams(weightG) - toShownGrams(goalG);
  const grams = Math.abs(difference);
  if (difference >= 0) return { kind: 'above', grams };
  if (grams > goalG * WELL_BELOW_SHARE) return { kind: 'well_below', grams };
  return { kind: 'below', grams };
}

/** Where a weight sits on the bar, from 0 to 100 with the goal at 50; beyond the span it stops at the end. */
export function barPosition(weightG: number, goalG: number): number {
  const share = (weightG - goalG) / (goalG * BAR_SPAN_SHARE);
  return 50 + 50 * Math.min(1, Math.max(-1, share));
}
