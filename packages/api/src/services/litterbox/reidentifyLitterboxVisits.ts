import { isDeepStrictEqual } from 'node:util';
import type { Kysely } from 'kysely';
import {
  decodeLitterboxRawData,
  deriveLitterboxSampleRateHz,
  type DecodedLitterboxRawData,
  type LitterboxRulesDTO,
  type LitterboxUseEliminationType,
} from 'shared';

import type { Database } from '../../database/index.ts';
import type { Event } from '../../database/types/EventTable.ts';
import {
  type EventAttributionColumns,
  isNonPetCause,
} from '../../domain/eventAttribution.ts';
import type {
  LitterboxUseEventData,
  WeightMeasurementEventData,
} from '../../domain/events.ts';
import { visitDataFrom } from '../devices/providers/esphome/analyzeLitterboxUse.ts';
import { referenceWeights } from '../pets/referenceWeights.ts';
import { recordVerdict } from '../verdicts/eventVerdicts.ts';
import { resolveAttribution } from '../verdicts/resolveVerdicts.ts';
import { getCatCandidates, getLitterboxRules } from './litterboxRules.ts';
import { belowCatWeight } from './scaleMovement.ts';
import { recordVisitWeight } from './recordVisitWeight.ts';
import { scoreTrace } from './scoreTrace.ts';
import { laterWasteG, shouldJudge } from './visitEligibility.ts';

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
    before.brief_still !== after.brief_still ||
    !isDeepStrictEqual(before.segments ?? null, after.segments ?? null)
  );
}

/**
 * Makes a visit's weight reading say `grams` under whoever the visit is now put
 * down to, or removes it when nothing was weighed. A number a person reviewed is
 * kept, and one a person deleted is not taken again.
 */
async function syncWeightReading(
  db: Kysely<Database>,
  visit: Event,
  attribution: EventAttributionColumns,
  grams: number | null,
  removedByPerson: boolean,
): Promise<boolean> {
  const child = await db
    .selectFrom('event')
    .selectAll()
    .where('parent_event_id', '=', visit.id)
    .where('type', '=', 'weight_measurement')
    .executeTakeFirst();
  // `recordVerdict` moved it along with its visit, unless that lost its pet.
  if (child?.human_reviewed) {
    return attribution.pet_id !== null && attribution.pet_id !== visit.pet_id;
  }
  if (!child && removedByPerson) return false;

  if (grams === null) {
    if (!child) return false;
    await db.deleteFrom('event').where('id', '=', child.id).execute();
    return true;
  }

  if (!child) {
    await recordVisitWeight(
      db,
      {
        deviceId: visit.device_id,
        timestamp: visit.timestamp,
        pet_id: attribution.pet_id,
        attributed_by: attribution.attributed_by ?? undefined,
      },
      visit.id,
      grams,
    );
    return true;
  }

  const data: WeightMeasurementEventData = {
    type: 'weight_measurement',
    weight: Math.round(grams),
  };
  const moved = attribution.pet_id !== visit.pet_id;
  if (
    child.pet_id === attribution.pet_id &&
    child.data.type === 'weight_measurement' &&
    child.data.weight === data.weight
  ) {
    return moved;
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
  const catWeights = await referenceWeights(db, at);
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

/** Judges one stored visit again by `rules`; one a person reviewed keeps its verdict. */
export async function rescoreVisit(
  db: Kysely<Database>,
  row: Event,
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
    scoreTrace({
      weightsG: decoded.weights,
      sampleRateHz,
      cats: await getCatCandidates(db, row.timestamp, rules, judgeAsPetId),
      box: rules.box,
      judgeAsPetId,
      laterWasteG: laterWasteG(decoded, existing.elimination_weight),
    });

  // Judged without the pet a person named, to see whether the rules would have
  // reached the same answer by themselves.
  if (row.human_reviewed) {
    const { analysis, verdict } = await judge(null);
    return {
      kind: 'reviewed',
      matches:
        resolveAttribution([verdict]).pet_id === row.pet_id &&
        analysis.eliminationType === existing.elimination_type,
    };
  }

  // A pet a person named or a chip read stands, whatever the visit weighs.
  let keptPetId =
    row.attributed_by === 'manual' || row.attributed_by === 'microchip'
      ? row.pet_id
      : null;
  let score = await judge(keptPetId);
  // A camera's pet gives way to a weight that fits one cat, as at ingest. Where
  // the weight fits none it stands, and where it fits several it chooses.
  if (row.attributed_by === 'recognizer' && row.pet_id !== null) {
    const fits = score.candidates;
    if (fits.length === 0) keptPetId = row.pet_id;
    if (fits.length === 0 || (fits.length > 1 && fits.includes(row.pet_id))) {
      score = await judge(row.pet_id);
    }
  }

  let recorded = await recordVerdict(db, row.id, score.verdict);
  if (!recorded) return { kind: 'skipped' };
  const { before, after } = recorded;
  // This pass handed the visit to the camera's cat, so that cat's rule applies.
  if (
    after.attributed_by === 'recognizer' &&
    after.pet_id !== null &&
    after.pet_id !== score.analysis.judgedAsPetId
  ) {
    score = await judge(after.pet_id);
    recorded = await recordVerdict(db, row.id, score.verdict);
    if (!recorded) return { kind: 'skipped' };
  }
  const { verdicts } = recorded;
  const { analysis, candidates } = score;
  const petChanged = after.pet_id !== before.pet_id;

  const data = visitDataFrom(existing, analysis, sampleRateHz);
  const analysisChanged = litterboxDataAnalysisChanged(existing, data);
  const rulesChanged = !isDeepStrictEqual(existing.analysis, data.analysis);

  if (analysisChanged || rulesChanged || markChanged) {
    await db
      .updateTable('event')
      .set({ data })
      .where('id', '=', row.id)
      .execute();
  }

  // A cat was weighed even when the weight cannot say which.
  const grams =
    candidates.length > 0 && !isNonPetCause(after.caused_by)
      ? analysis.catWeightG
      : null;
  const weightChanged =
    keptPetId === null &&
    (await syncWeightReading(
      db,
      row,
      after,
      grams,
      row.data.cat_weight_removed === true ||
        verdicts.some(({ result }) => result.cat_weight_removed),
    ));

  return {
    kind: 'rescored',
    from: { pet_id: row.pet_id, elimination_type: existing.elimination_type },
    to: { pet_id: after.pet_id, elimination_type: data.elimination_type },
    petChanged,
    weightChanged,
    analysisChanged,
  };
}

/**
 * Judges past visits to one device, or to several, again by the rules saved now.
 * Oldest first whatever the device: each visit's cat weights come from the ones
 * before it, in any box. Reads and writes only
 * through `db` and opens no transaction: a caller passes one, to have the
 * re-score land whole or to roll it all back. With `petId`, only the visits now
 * put down to that pet.
 */
export async function reidentifyLitterboxVisits(
  db: Kysely<Database>,
  deviceId: number | readonly number[],
  after: Date,
  petId?: number,
): Promise<RescoreResult> {
  const deviceIds = typeof deviceId === 'number' ? [deviceId] : deviceId;
  const rulesByDevice = new Map<number | null, LitterboxRulesDTO>();
  for (const id of deviceIds) {
    rulesByDevice.set(id, await getLitterboxRules(db, id));
  }
  const visits = await db
    .selectFrom('event')
    .selectAll()
    .where('device_id', 'in', deviceIds)
    .where('parent_event_id', 'is', null)
    .where('type', '=', 'litterbox_use')
    .where('timestamp', '>', after)
    .$if(petId !== undefined, (qb) => qb.where('pet_id', '=', petId!))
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
    const outcome = await rescoreVisit(
      db,
      row,
      rulesByDevice.get(row.device_id)!,
    );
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
