/**
 * A clean, dry box reads within about 10 g each time. The box takes nothing
 * further off than 150 g for an empty box, so the limit has to stay below that.
 */
export const EMPTY_BOX_LIMIT_G = 50;
/** The least the box takes for a refill, and more than filling by eye varies. */
export const FULL_LITTER_LIMIT_G = 300;

/** Whether a weight is far enough from one the user has already settled. */
const isNews = (grams: number, settledG: number | null, limitG: number) =>
  settledG === null || Math.abs(grams - settledG) >= limitG;

/** How far the empty box is off its stored weight, or null when not worth saying. */
export function emptyBoxChange(
  measuredG: number | null,
  storedG: number | null,
  dismissedG: number | null,
): number | null {
  if (measuredG === null || !storedG) return null;
  const isDue =
    isNews(measuredG, storedG, EMPTY_BOX_LIMIT_G) &&
    isNews(measuredG, dismissedG, EMPTY_BOX_LIMIT_G);
  return isDue ? Math.round(measuredG - storedG) : null;
}

/** How much more litter there is than the full weight, or null likewise. */
export function litterOverFull(
  litterG: number | null,
  fullG: number | null,
  dismissedG: number | null,
): number | null {
  if (litterG === null || !fullG) return null;
  const overG = Math.round(litterG - fullG);
  const isDue =
    overG >= FULL_LITTER_LIMIT_G &&
    isNews(litterG, dismissedG, FULL_LITTER_LIMIT_G);
  return isDue ? overG : null;
}
