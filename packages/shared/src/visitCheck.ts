import { closeSquatLimits, isCloseSquat, longestSquat } from './closeSquat.ts';
import { LITTERBOX_SAMPLE_HZ } from './schemas/api/events.ts';
import type { GetEventListItemDTO } from './schemas/api/events.ts';
import type { LitterboxUseEliminationType } from './schemas/api/eliminationType.ts';
import type { LitterboxPetRules } from './schemas/api/litterboxRules.ts';

type Visit = Pick<GetEventListItemDTO, 'caused_by' | 'human_reviewed' | 'data'>;

/**
 * Why a visit is worth a look in the litter box, or null. No reason
 * changes a verdict, and a person's check ends them all.
 *
 * - `nothing_left`: the cat held still for a countable spell, as for a pee or a
 *   poop, but the scale found nothing. It may only have rested, or the scale's
 *   level was off. A spell that counts only with waste (`brief_still`) will do.
 * - `close_call`: see `isCloseCall`. The other two are close calls where the
 *   time before the squat was as long as for a poop, or as short as for a pee,
 *   against the verdict.
 */
export type VisitCheckReason =
  | 'nothing_left'
  | 'close_call'
  | 'close_call_long_before'
  | 'close_call_short_before';

export function visitCheckReason({
  caused_by,
  human_reviewed,
  data,
}: Visit): VisitCheckReason | null {
  if (caused_by !== 'pet' || human_reviewed || data.type !== 'litterbox_use') {
    return null;
  }
  if (data.elimination_type === 'no_elimination' && data.brief_still) {
    return 'nothing_left';
  }
  const hz = data.sample_rate_hz ?? LITTERBOX_SAMPLE_HZ;
  const squat = longestSquat(data.segments ?? [], hz);
  if (squat === null) return null;
  if (data.elimination_type === 'no_elimination') return 'nothing_left';
  const rules = data.analysis?.pet;
  if (!rules || !isCloseCall(data.elimination_type, rules, squat.stillS)) {
    return null;
  }
  const isLongBefore = squat.beforeS > closeSquatLimits(rules).longBeforeS;
  if (isLongBefore === (data.elimination_type === 'defecation')) {
    return 'close_call';
  }
  return isLongBefore ? 'close_call_long_before' : 'close_call_short_before';
}

/**
 * A visit judged by length whose true answer would tell most about that rule:
 * the squat was neither short nor long, or length alone says otherwise.
 */
function isCloseCall(
  elimination_type: LitterboxUseEliminationType,
  rules: LitterboxPetRules,
  stillS: number,
): boolean {
  if (rules.rule !== 'duration') return false;
  if (elimination_type !== 'urination' && elimination_type !== 'defecation') {
    return false;
  }
  const byLength = stillS > rules.longest_pee_s ? 'defecation' : 'urination';
  return (
    byLength !== elimination_type ||
    isCloseSquat(stillS, closeSquatLimits(rules))
  );
}
