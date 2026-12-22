import type { Kysely } from 'kysely';
import type { LitterboxRulesDTO, LitterboxRulesPreviewDTO } from 'shared';

import type { Database } from '../../database/index.ts';
import { saveLitterboxRules } from './litterboxRules.ts';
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
  deviceId: number,
  rules: LitterboxRulesDTO,
): Promise<RescoreResult> {
  try {
    return await db.transaction().execute(async (trx) => {
      await saveLitterboxRules(trx, deviceId, rules);
      throw new PreviewRollback(
        await reidentifyLitterboxVisits(trx, deviceId, new Date(0)),
      );
    });
  } catch (error) {
    if (error instanceof PreviewRollback) return error.result;
    throw error;
  }
}

/** What re-scoring every past visit by `rules` would change, newest first. */
export async function previewLitterboxRules(
  db: Kysely<Database>,
  deviceId: number,
  rules: LitterboxRulesDTO,
): Promise<LitterboxRulesPreviewDTO> {
  const { processed, skipped, changes, updated_weight, reviewed } =
    await dryRun(db, deviceId, rules);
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
