import type { Kysely } from 'kysely';
import type {
  LitterboxPetRules,
  LitterboxRulesDTO,
  LitterboxRulesPreviewDTO,
} from 'shared';

import type { Database } from '../../database/index.ts';
import { saveLitterboxRules, savePetRules } from './litterboxRules.ts';
import {
  reidentifyLitterboxVisits,
  type RescoreResult,
} from './reidentifyLitterboxVisits.ts';

/** Thrown to undo a preview's writes; caught nowhere else. */
class PreviewRollback extends Error {
  readonly result: RescoreResult;

  constructor(result: RescoreResult) {
    super('Preview rollback');
    this.result = result;
  }
}

/** Saves and re-scores for real, then rolls both back. */
async function dryRun(
  db: Kysely<Database>,
  saveAndRescore: (trx: Kysely<Database>) => Promise<RescoreResult>,
): Promise<RescoreResult> {
  try {
    return await db.transaction().execute(async (trx) => {
      throw new PreviewRollback(await saveAndRescore(trx));
    });
  } catch (error) {
    if (error instanceof PreviewRollback) return error.result;
    throw error;
  }
}

/** What re-scoring the box's past visits by `rules` would change. */
export async function previewLitterboxRules(
  db: Kysely<Database>,
  deviceId: number,
  rules: LitterboxRulesDTO,
): Promise<LitterboxRulesPreviewDTO> {
  return toPreview(
    await dryRun(db, async (trx) => {
      await saveLitterboxRules(trx, deviceId, rules);
      return reidentifyLitterboxVisits(trx, deviceId, new Date(0));
    }),
  );
}

/** What re-scoring the pet's past visits to `deviceIds` would change. */
export async function previewPetRules(
  db: Kysely<Database>,
  petId: number,
  rules: LitterboxPetRules,
  deviceIds: readonly number[],
): Promise<LitterboxRulesPreviewDTO> {
  return toPreview(
    await dryRun(db, async (trx) => {
      await savePetRules(trx, petId, rules);
      return reidentifyLitterboxVisits(trx, deviceIds, new Date(0), petId);
    }),
  );
}

/** The changes newest first. */
function toPreview({
  processed,
  skipped,
  changes,
  updated_weight,
  reviewed,
}: RescoreResult): LitterboxRulesPreviewDTO {
  return {
    visits: processed - skipped,
    changes: changes.toReversed().map((change) => ({
      ...change,
      timestamp: change.timestamp.toISOString(),
    })),
    weight_changes: updated_weight,
    reviewed,
  };
}
