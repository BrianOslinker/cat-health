import type { GetEventListItemDTO } from './schemas/api/events.ts';

/**
 * Whether a visit is worth a look in the litter box: the cat held still for a
 * countable spell, as for a pee or a poop, but the scale found nothing left.
 * It may only have rested, or the scale's level was off. It changes no
 * verdict, and a person's check ends it.
 */
export function isUnweighedHold({
  caused_by,
  human_reviewed,
  data,
}: Pick<
  GetEventListItemDTO,
  'caused_by' | 'human_reviewed' | 'data'
>): boolean {
  return (
    caused_by === 'pet' &&
    !human_reviewed &&
    data.type === 'litterbox_use' &&
    data.elimination_type === 'no_elimination' &&
    (data.segments ?? []).some(({ state }) => state === 'eliminating')
  );
}
