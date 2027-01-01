const STEP = 5;
/** Below this a steady temperature would look like a wild one. */
const LEAST_SPAN = 10;

/** The lines of a chart around these temperatures: its bottom, middle and top. */
export function temperatureTicks(
  temperatures: readonly number[],
): [number, number, number] {
  const bottom = (Math.ceil(Math.min(...temperatures) / STEP) - 1) * STEP;
  const span =
    Math.ceil((Math.max(...temperatures) - bottom) / LEAST_SPAN) * LEAST_SPAN;
  return [bottom, bottom + span / 2, bottom + span];
}
