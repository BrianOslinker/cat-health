import { isDeepStrictEqual } from 'node:util';
import type { Kysely, Selectable } from 'kysely';
import {
  decodeLitterboxRawData,
  deriveLitterboxSampleRateHz,
  type DecodedLitterboxRawData,
  type LitterboxRulesDTO,
  type LitterboxUseEliminationType,
} from 'shared';

import type { Database } from '../../database/index.ts';
import type { EventTable } from '../../database/types/EventTable.ts';
import {
  attributionColumns,
  isNonPetCause,
} from '../../domain/eventAttribution.ts';
import type {
  LitterboxUseEventData,
  WeightMeasurementEventData,
} from '../../domain/events.ts';
import { visitDataFrom } from '../devices/providers/esphome/analyzeLitterboxUse.ts';
import { analyzeVisit } from './analyzeVisit.ts';
import { getLitterboxCandidateWeights } from './candidateWeights.ts';
import { getCatCandidates, getLitterboxRules } from './litterboxRules.ts';
import { belowCatWeight } from './scaleMovement.ts';
import { shouldJudge } from './visitEligibility.ts';
import { moveVisitWeight } from './visitWeight.ts';

export interface ReidentifyLitterboxVisitsResult {
  processed: number;
  updated_pet: number;
  updated_weight: number;
  updated_analysis: number;
  skipped: number;
}

export interface VisitVerdict {
  pet_id: number | null;
  elimination_type: LitterboxUseEliminationType;
}

export interface RescoreResult extends ReidentifyLitterboxVisitsResult {
  /** Visits whose pet or type the re-score changed. */
  changes: {
    event_id: number;
    timestamp: Date;
    from: VisitVerdict;
    to: VisitVerdict;
  }[];
  /** How many visits a person reviewed, and how many the rules agree with. */
  reviewed: { total: number; matching: number };
}

type VisitOutcome =
  | { kind: 'skipped' }
  | { kind: 'reviewed'; matches: boolean }
  | {
      kind: 'rescored';
      from: VisitVerdict;
      to: VisitVerdict;
      petChanged: boolean;
      weightChanged: boolean;
      analysisChanged: boolean;
    };

function litterboxDataAnalysisChanged(
  before: LitterboxUseEventData,
  after: LitterboxUseEventData,
): boolean {
  return (
    before.elimination_type !== after.elimination_type ||
    (before.straining ?? false) !== (after.straining ?? false) ||
    before.sample_rate_hz !== after.sample_rate_hz ||
    !isDeepStrictEqual(before.segments ?? null, after.segments ?? null)
  );
}

/**
 * Makes a visit's weight reading the given pet's, or removes it when there is
 * none to record. A number a person reviewed is kept, and only goes along when
 * the visit is matched to another pet; one a person deleted is not taken again.
 */
async function syncWeightReading(
  db: Kysely<Database>,
  visit: Selectable<EventTable>,
  petId: number | null,
  catWeightG: number | null,
): Promise<boolean> {
  const child = await db
    .selectFrom('event')
    .selectAll()
    .where('parent_event_id', '=', visit.id)
    .where('type', '=', 'weight_measurement')
    .executeTakeFirst();
  if (child?.human_reviewed) {
    if (petId === null) return false;
    return moveVisitWeight(
      db,
      visit.id,
      attributionColumns('pet', petId, 'weight'),
    );
  }
  if (
    !child &&
    visit.data.type === 'litterbox_use' &&
    visit.data.cat_weight_removed
  ) {
    return false;
  }

  if (petId === null || catWeightG === null) {
    if (!child) return false;
    await db.deleteFrom('event').where('id', '=', child.id).execute();
    return true;
  }

  const data: WeightMeasurementEventData = {
    type: 'weight_measurement',
    weight: Math.round(catWeightG),
  };
  // A weight reading only exists when the analyzer matched a pet, so the
  // child always carries that same pet on the same basis as its parent.
  const attribution = attributionColumns('pet', petId, 'weight');

  if (!child) {
    await db
      .insertInto('event')
      .values({
        parent_event_id: visit.id,
        ...attribution,
        device_id: visit.device_id,
        timestamp: visit.timestamp,
        recorded_at: new Date(),
        data,
        raw_data: null,
      })
      .execute();
    return true;
  }

  if (
    child.pet_id === petId &&
    child.data.type === 'weight_measurement' &&
    child.data.weight === data.weight
  ) {
    return false;
  }
  await db
    .updateTable('event')
    .set({ ...attribution, data })
    .where('id', '=', child.id)
    .execute();
  return true;
}

/** `existing` with `belowCatWeight` said again, by the cats' weights at `at`. */
async function withWeightMark(
  db: Kysely<Database>,
  at: Date,
  existing: LitterboxUseEventData,
  decoded: DecodedLitterboxRawData,
  sampleRateHz: number,
): Promise<LitterboxUseEventData> {
  const catWeights = await getLitterboxCandidateWeights(db, at);
  const data = { ...existing };
  delete data.below_cat_weight;
  return {
    ...data,
    ...belowCatWeight(
      {
        weightsG: decoded.weights,
        sampleRateHz,
        catWeightsG: [...catWeights.values()],
      },
      decoded.deviceVisit?.trailer,
    ),
  };
}

async function rescoreVisit(
  db: Kysely<Database>,
  row: Selectable<EventTable>,
  rules: LitterboxRulesDTO,
): Promise<VisitOutcome> {
  if (row.data.type !== 'litterbox_use') return { kind: 'skipped' };
  const decoded = row.raw_data ? decodeLitterboxRawData(row.raw_data) : null;
  if (!decoded?.weights.length) return { kind: 'skipped' };

  const sampleRateHz = deriveLitterboxSampleRateHz(decoded, row.data.duration);
  const existing = row.human_reviewed
    ? row.data
    : await withWeightMark(db, row.timestamp, row.data, decoded, sampleRateHz);
  const markChanged = existing.below_cat_weight !== row.data.below_cat_weight;

  if (!shouldJudge(decoded)) {
    if (markChanged) {
      await db
        .updateTable('event')
        .set({ data: existing })
        .where('id', '=', row.id)
        .execute();
    }
    return { kind: 'skipped' };
  }

  const judge = async (judgeAsPetId: number | null) =>
    analyzeVisit({
      weightsG: decoded.weights,
      sampleRateHz,
      cats: await getCatCandidates(db, row.timestamp, rules, judgeAsPetId),
      box: rules.box,
      judgeAsPetId,
    });

  // A pet a person named or a chip read stands, whatever the visit weighs. A
  // reviewed visit is judged without it, to see whether the rules would have
  // reached the same answer by themselves.
  let keptPetId =
    !row.human_reviewed &&
    (row.attributed_by === 'manual' || row.attributed_by === 'microchip')
      ? row.pet_id
      : null;
  let analysis = await judge(keptPetId);
  // A camera's pet gives way to a weight match, as at ingest, and stands
  // where there is none.
  if (
    !row.human_reviewed &&
    row.attributed_by === 'recognizer' &&
    row.pet_id !== null &&
    analysis.petId === null
  ) {
    keptPetId = row.pet_id;
    analysis = await judge(keptPetId);
  }

  if (row.human_reviewed) {
    return {
      kind: 'reviewed',
      matches:
        analysis.petId === row.pet_id &&
        analysis.eliminationType === existing.elimination_type,
    };
  }

  // So does a cause that is no pet: weight alone would hand back the guess
  // already rejected.
  const keepsPet = keptPetId !== null || isNonPetCause(row.caused_by);
  const petId = keepsPet ? row.pet_id : analysis.petId;
  const petChanged = petId !== row.pet_id;

  const data = visitDataFrom(existing, analysis, sampleRateHz);
  const analysisChanged = litterboxDataAnalysisChanged(existing, data);
  const rulesChanged = !isDeepStrictEqual(existing.analysis, data.analysis);

  if (petChanged || analysisChanged || rulesChanged || markChanged) {
    await db
      .updateTable('event')
      .set({
        // Weight is the whole basis for this pass, so it is what gets recorded.
        // Losing a match returns the visit to unresolved rather than asserting
        // a cause the analyzer never established.
        ...(petChanged
          ? attributionColumns(
              petId !== null ? 'pet' : 'unknown',
              petId,
              petId !== null ? 'weight' : null,
            )
          : {}),
        data,
      })
      .where('id', '=', row.id)
      .execute();
  }

  const weightChanged =
    keptPetId === null &&
    (await syncWeightReading(db, row, petId, analysis.catWeightG));

  return {
    kind: 'rescored',
    from: { pet_id: row.pet_id, elimination_type: existing.elimination_type },
    to: { pet_id: petId, elimination_type: data.elimination_type },
    petChanged,
    weightChanged,
    analysisChanged,
  };
}

/**
 * Judges a device's past visits again by the rules saved now, oldest first:
 * each visit's cat weights come from the ones before it. Reads and writes only
 * through `db` and opens no transaction: a caller passes one, to have the
 * re-score land whole or to roll it all back.
 */
export async function reidentifyLitterboxVisits(
  db: Kysely<Database>,
  deviceId: number,
  after: Date,
): Promise<RescoreResult> {
  const rules = await getLitterboxRules(db, deviceId);
  const visits = await db
    .selectFrom('event')
    .selectAll()
    .where('device_id', '=', deviceId)
    .where('parent_event_id', 'is', null)
    .where('type', '=', 'litterbox_use')
    .where('timestamp', '>', after)
    .orderBy('timestamp', 'asc')
    .execute();

  const result: RescoreResult = {
    processed: visits.length,
    updated_pet: 0,
    updated_weight: 0,
    updated_analysis: 0,
    skipped: 0,
    changes: [],
    reviewed: { total: 0, matching: 0 },
  };

  for (const row of visits) {
    const outcome = await rescoreVisit(db, row, rules);
    if (outcome.kind === 'skipped') {
      result.skipped += 1;
    } else if (outcome.kind === 'reviewed') {
      result.reviewed.total += 1;
      if (outcome.matches) result.reviewed.matching += 1;
    } else {
      const { from, to } = outcome;
      if (outcome.petChanged) result.updated_pet += 1;
      if (outcome.weightChanged) result.updated_weight += 1;
      if (outcome.analysisChanged) result.updated_analysis += 1;
      if (!isDeepStrictEqual(from, to)) {
        result.changes.push({
          event_id: row.id,
          timestamp: row.timestamp,
          from,
          to,
        });
      }
    }
  }

  return result;
}
