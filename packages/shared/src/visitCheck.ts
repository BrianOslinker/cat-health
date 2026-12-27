import { LITTERBOX_SAMPLE_HZ } from './schemas/api/events.ts';
import type { GetEventListItemDTO } from './schemas/api/events.ts';

type Visit = Pick<GetEventListItemDTO, 'caused_by' | 'human_reviewed' | 'data'>;

/**
 * Why a visit is worth a look in the litter box, or null. Neither reason
 * changes a verdict, and a person's check ends both.
 *
 * - `nothing_left`: the cat held still for a countable spell, as for a pee or a
 *   poop, but the scale found nothing. It may only have rested, or the scale's
 *   level was off.
 * - `close_call`: see `isCloseCall`.
 */
export type VisitCheckReason = 'nothing_left' | 'close_call';

export function visitCheckReason({
  caused_by,
  human_reviewed,
  data,
}: Visit): VisitCheckReason | null {
  if (caused_by !== 'pet' || human_reviewed || data.type !== 'litterbox_use') {
    return null;
  }
  const hz = data.sample_rate_hz ?? LITTERBOX_SAMPLE_HZ;
  const stillS = (data.segments ?? [])
    .filter(({ state }) => state === 'eliminating')
    .map(({ start, end }) => (end - start) / hz);
  if (stillS.length === 0) return null;
  if (data.elimination_type === 'no_elimination') return 'nothing_left';
  return isCloseCall(data, Math.max(...stillS)) ? 'close_call' : null;
}

/** Squats of about this long are where pees and poops meet. */
const CLOSE_CALL_S = { from: 8, to: 13 };

/**
 * A visit judged by length and sway whose true answer would tell most about
 * that rule: length alone says otherwise, or the squat was neither short nor
 * long.
 */
function isCloseCall(
  {
    elimination_type,
    analysis,
  }: Extract<Visit['data'], { type: 'litterbox_use' }>,
  longestStillS: number,
): boolean {
  const rules = analysis?.pet;
  if (rules?.rule !== 'duration' || !rules.with_sway) return false;
  if (elimination_type !== 'urination' && elimination_type !== 'defecation') {
    return false;
  }
  const seconds = Math.round(longestStillS * 10) / 10;
  const byLength = seconds > rules.longest_pee_s ? 'defecation' : 'urination';
  return (
    byLength !== elimination_type ||
    (seconds >= CLOSE_CALL_S.from && seconds <= CLOSE_CALL_S.to)
  );
}
