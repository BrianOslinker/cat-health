import { isScaleMovement, type GetEventListItemDTO } from 'shared';

/** Splits a list into runs: scale movements in a row together, all else alone. */
export function groupScaleMovements(
  events: readonly GetEventListItemDTO[],
): GetEventListItemDTO[][] {
  const runs: GetEventListItemDTO[][] = [];
  for (const event of events) {
    const run = runs.at(-1);
    if (run && isScaleMovement(event) && isScaleMovement(run[0])) {
      run.push(event);
    } else {
      runs.push([event]);
    }
  }
  return runs;
}
