import type { Database } from '../../../../database/index.ts';
import type { LitterboxUseEventData } from '../../../../domain/events.ts';
import type { Kysely } from 'kysely';

import {
  decodeLitterboxRawData,
  deriveLitterboxSampleRateHz,
  type LitterboxUseEliminationType,
} from 'shared';
import {
  getCatCandidates,
  getLitterboxRules,
} from '../../../litterbox/litterboxRules.ts';
import type { VisitAnalysis } from '../../../litterbox/analyzeVisit.ts';
import { scoreTrace } from '../../../litterbox/scoreTrace.ts';
import { laterWasteG } from '../../../litterbox/visitEligibility.ts';
import type { VerdictInput } from '../../../verdicts/eventVerdicts.ts';

const NO_ELIMINATION_THRESHOLD = 10;

/**
 * An elimination was detected but almost nothing landed in the litter. A box
 * that does not weigh waste gives nothing to judge it by.
 */
export function isStraining(
  eliminationType: LitterboxUseEliminationType,
  eliminationWeightG: number | undefined,
): boolean {
  return (
    eliminationWeightG !== undefined &&
    eliminationType !== 'no_elimination' &&
    eliminationWeightG < NO_ELIMINATION_THRESHOLD
  );
}

/** A visit's persisted `data` with the verdict `analyzeVisit` reached. */
export function visitDataFrom(
  existing: LitterboxUseEventData,
  analysis: VisitAnalysis,
  sampleRateHz: number,
): LitterboxUseEventData {
  const kept = { ...existing };
  delete kept.brief_still;
  return {
    ...kept,
    ...(analysis.briefStill ? { brief_still: true } : {}),
    elimination_type: analysis.eliminationType,
    straining: isStraining(
      analysis.eliminationType,
      existing.elimination_weight,
    ),
    segments: analysis.segments,
    sample_rate_hz: sampleRateHz,
    analysis: analysis.analysis,
  };
}

/**
 * Judges a stored visit again because a person asked, whatever its trace holds;
 * returns the `data` to persist and the verdict behind it. The pet the visit is
 * filed under, if any, says whose rule to use. The verdict says what the visit
 * was and leaves out who, which this run does not judge.
 */
export async function computeLitterboxAnalysisData(
  db: Kysely<Database>,
  params: {
    deviceId: number | null;
    petId: number | null;
    timestamp: Date;
    raw_data: Buffer | null;
    existing: LitterboxUseEventData;
  },
): Promise<
  | { ok: true; data: LitterboxUseEventData; verdict: VerdictInput }
  | { ok: false; error: 'no_raw_data' | 'decode_failed' }
> {
  const decoded = params.raw_data
    ? decodeLitterboxRawData(params.raw_data)
    : null;
  if (!decoded?.weights.length) {
    return params.raw_data && params.raw_data.length > 0
      ? { ok: false, error: 'decode_failed' }
      : { ok: false, error: 'no_raw_data' };
  }

  const rules = await getLitterboxRules(db, params.deviceId);
  const sampleRateHz = deriveLitterboxSampleRateHz(
    decoded,
    params.existing.duration,
  );
  const { analysis, verdict } = scoreTrace({
    weightsG: decoded.weights,
    sampleRateHz,
    cats: await getCatCandidates(db, params.timestamp, rules, params.petId),
    box: rules.box,
    judgeAsPetId: params.petId,
    laterWasteG: laterWasteG(decoded, params.existing.elimination_weight),
  });
  const { elimination_type, segments } = verdict.result;

  return {
    ok: true,
    data: visitDataFrom(params.existing, analysis, sampleRateHz),
    verdict: { ...verdict, result: { elimination_type, segments } },
  };
}
