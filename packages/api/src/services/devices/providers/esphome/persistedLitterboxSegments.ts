import type { LitterboxAnalysisStatePeriod } from 'shared';

import { periodEliminationType, type StatePeriod } from './StateAnalyzer.ts';

/** `label` says what a still period was; undefined leaves it unlabelled. */
export function persistedLitterboxSegments(
  periods: StatePeriod[],
  label: (
    period: StatePeriod,
  ) => 'urination' | 'defecation' | undefined = periodEliminationType,
): LitterboxAnalysisStatePeriod[] {
  return periods.map((p) => {
    const row: LitterboxAnalysisStatePeriod = {
      state: p.state,
      start: p.start,
      end: p.end,
    };
    const type = p.state === 'eliminating' ? label(p) : undefined;
    if (type !== undefined) row.elimination_type = type;
    return row;
  });
}
