import type { Database } from '../../../../database/index.ts';
import type { LitterboxUseEventData } from '../../../../domain/events.ts';
import type { Kysely } from 'kysely';

import {
  decodeLitterboxRawData,
  deriveLitterboxSampleRateHz,
  type LitterboxUseEliminationType,
} from 'shared';
import {
  analyzeVisit,
  type VisitAnalysis,
} from '../../../litterbox/analyzeVisit.ts';
import {
  getCatCandidates,
  getLitterboxRules,
} from '../../../litterbox/litterboxRules.ts';
import { attributionCandidatesAt } from '../../../events/petPresence.ts';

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
  return {
    ...existing,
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
 * One pet's latest weight event before `before`: a single seek on
 * `idx_event_pet_type_timestamp`.
 */
function latestWeightQuery(db: Kysely<Database>, petId: number, before: Date) {
  return db
    .selectFrom('event')
    .select(['pet_id', 'data'])
    .where('pet_id', '=', petId)
    .where('type', '=', 'weight_measurement')
    .where('timestamp', '<', before)
    .orderBy('timestamp', 'desc')
    .orderBy('id', 'desc')
    .limit(1);
}

/**
 * Each pet's latest weight strictly before `beforeTimestamp`. One seek per pet
 * on `idx_event_pet_type_timestamp`.
 */
export async function getLatestPetWeightsGrams(
  db: Kysely<Database>,
  beforeTimestamp: Date,
  petIds?: readonly number[],
): Promise<Map<number, number>> {
  const ids =
    petIds ??
    (await db.selectFrom('pet').select('id').execute()).map((pet) => pet.id);

  const rows = await Promise.all(
    ids.map((petId) =>
      latestWeightQuery(db, petId, beforeTimestamp).executeTakeFirst(),
    ),
  );

  const latestWeights = new Map<number, number>();
  for (const row of rows) {
    if (
      row?.pet_id != null &&
      row.data.type === 'weight_measurement' &&
      typeof row.data.weight === 'number'
    ) {
      latestWeights.set(row.pet_id, row.data.weight);
    }
  }
  return latestWeights;
}

/**
 * The litterbox's candidate roster for a visit at `at`: latest weights of the
 * pets `isAttributionCandidate` allows at that moment.
 */
export async function getLitterboxCandidateWeights(
  db: Kysely<Database>,
  at: Date,
): Promise<Map<number, number>> {
  const petIds = (await db.selectFrom('pet').select('id').execute()).map(
    (pet) => pet.id,
  );
  const [weights, candidates] = await Promise.all([
    getLatestPetWeightsGrams(db, at, petIds),
    attributionCandidatesAt(db, petIds, at),
  ]);
  return new Map([...weights].filter(([petId]) => candidates.has(petId)));
}

/**
 * Judges a stored visit again because a person asked, whatever its trace holds;
 * returns the `data` to persist. The pet the visit is filed under, if any, says
 * whose rule to use.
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
  | { ok: true; data: LitterboxUseEventData }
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
  const analysis = analyzeVisit({
    weightsG: decoded.weights,
    sampleRateHz,
    cats: await getCatCandidates(db, params.timestamp, rules, params.petId),
    box: rules.box,
    judgeAsPetId: params.petId,
  });

  return {
    ok: true,
    data: visitDataFrom(params.existing, analysis, sampleRateHz),
  };
}
