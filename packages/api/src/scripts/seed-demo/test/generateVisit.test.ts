import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decodeLitterboxRawData,
  DEFAULT_LITTERBOX_BOX_RULES,
  DEFAULT_LITTERBOX_PET_RULES,
  type LitterboxPetRules,
  type LitterboxUseEliminationType,
} from 'shared';

import { analyzeVisit } from '../../../services/litterbox/analyzeVisit.ts';
import { generateDemoVisit } from '../generateVisit.ts';

const CAT_G = 4200;

/** The rules' reading of a generated demo visit. */
function judge(
  eliminationType: LitterboxUseEliminationType,
  wasteG: number,
  rules: LitterboxPetRules = DEFAULT_LITTERBOX_PET_RULES,
) {
  const { rawData } = generateDemoVisit(new Date('2026-05-01T12:00:00.000Z'), {
    eliminationType,
    catWeightGrams: CAT_G,
    eliminationWeightGrams: wasteG,
    eliminationActiveSeconds: wasteG > 0 ? 20 : 0,
    straining: false,
    knownCatWeightsGrams: [CAT_G],
  });
  const decoded = decodeLitterboxRawData(rawData);
  assert.ok(decoded);
  return analyzeVisit({
    weightsG: decoded.weights,
    sampleRateHz: 10,
    cats: [{ petId: 1, weightG: CAT_G, rules }],
    box: DEFAULT_LITTERBOX_BOX_RULES,
  });
}

describe('generateDemoVisit', () => {
  for (const [type, wasteG] of [
    ['urination', 40],
    ['defecation', 60],
    ['no_elimination', 0],
  ] as const) {
    it(`leaves ${wasteG} g behind a demo ${type}`, () => {
      const verdict = judge(type, wasteG);

      assert.equal(verdict.petId, 1);
      assert.equal(verdict.wasteG, wasteG);
      assert.equal(verdict.eliminationType, type);
    });
  }

  it('is read by the duration rule as an elimination', () => {
    const verdict = judge('urination', 40, {
      ...DEFAULT_LITTERBOX_PET_RULES,
      rule: 'duration',
      longest_pee_s: 60,
    });

    assert.equal(verdict.eliminationType, 'urination');
  });
});
