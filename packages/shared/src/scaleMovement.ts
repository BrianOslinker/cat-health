import type { GetEventListItemDTO } from './schemas/api/events.ts';

/**
 * Whether a litter box record is the scale moving rather than a cat: too light
 * for one, with nothing found left behind and nobody named as its cause.
 * `scaleMovementRow` in the API is the same rule for a query.
 */
export function isScaleMovement({
  caused_by,
  data,
}: Pick<GetEventListItemDTO, 'caused_by' | 'data'>): boolean {
  return (
    caused_by === 'unknown' &&
    data.type === 'litterbox_use' &&
    data.elimination_type === 'no_elimination' &&
    data.below_cat_weight === true
  );
}

/** Movements within an hour that make a scale unsteady: an ordinary hour's cleaning makes up to 8, a loose connection dozens. */
export const UNSTEADY_SCALE_MOVEMENTS = 10;
