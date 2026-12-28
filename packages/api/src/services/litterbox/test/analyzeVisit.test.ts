import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DEFAULT_LITTERBOX_BOX_RULES,
  DEFAULT_LITTERBOX_PET_RULES,
  type LitterboxBoxRules,
} from 'shared';

import {
  movingCat,
  visitTrace,
} from '../../../../test/helpers/litterboxTraces.ts';
import { determineEliminationType } from '../../devices/providers/esphome/StateAnalyzer.ts';
import {
  DURATION_CAT_RULES,
  FIRMWARE_BOX_RULES,
} from '../../../../test/helpers/litterboxRules.ts';
import { averageCatWeight } from '../averageCatWeight.ts';
import {
  LITTERBOX_RULES_VERSION,
  analyzeVisit,
  type CatCandidate,
} from '../analyzeVisit.ts';

const HZ = 10;

const LIGHT_CAT: CatCandidate = {
  petId: 1,
  weightG: 5500,
  rules: DURATION_CAT_RULES,
};
const HEAVY_CAT: CatCandidate = {
  petId: 2,
  weightG: 7200,
  rules: DEFAULT_LITTERBOX_PET_RULES,
};

const judge = (
  weightsG: number[],
  overrides: Partial<Parameters<typeof analyzeVisit>[0]> = {},
) =>
  analyzeVisit({
    weightsG,
    sampleRateHz: HZ,
    // Heaviest first: candidates need not arrive in weight order.
    cats: [HEAVY_CAT, LIGHT_CAT],
    box: FIRMWARE_BOX_RULES,
    ...overrides,
  });

const lightVisit = (stillS: number, wobbleG: number, wasteG: number) =>
  visitTrace({ catG: LIGHT_CAT.weightG, stillS, wobbleG, wasteG });

/** A 10 Hz visit by the heavy cat, moving between and around still stretches. */
function heavyVisit(
  stretches: { stillS: number; wobbleG: number }[],
  betweenS: number,
): number[] {
  const { weightG } = HEAVY_CAT;
  const still = stretches.flatMap(({ stillS, wobbleG }, k) => [
    ...(k > 0 ? movingCat(betweenS, weightG) : []),
    ...Array.from(
      { length: stillS * HZ },
      (_, i) => weightG + wobbleG * Math.SQRT2 * Math.sin(1.3 * i),
    ),
  ]);
  return [
    ...Array.from({ length: 5 * HZ }, () => 0),
    ...movingCat(10, weightG),
    ...still,
    ...movingCat(10, weightG),
    ...Array.from({ length: 5 * HZ }, (_, i) => 30 + 0.3 * Math.sin(i)),
  ];
}

const stillLabels = (visit: ReturnType<typeof analyzeVisit>) =>
  visit.segments
    .filter((s) => s.state === 'eliminating')
    .map((s) => s.elimination_type);

describe('analyzeVisit type', () => {
  it("calls the duration cat's short still stretch a pee", () => {
    const visit = judge(lightVisit(6.5, 7, 30));
    assert.equal(visit.eliminationType, 'urination');
    assert.equal(visit.petId, 1);
    assert.equal(visit.judgedAsPetId, 1);
  });

  it('misses it with default rules', () => {
    const visit = judge(lightVisit(6.5, 7, 30), {
      cats: [{ ...LIGHT_CAT, rules: DEFAULT_LITTERBOX_PET_RULES }],
      box: DEFAULT_LITTERBOX_BOX_RULES,
    });
    assert.equal(visit.eliminationType, 'no_elimination');
    assert.equal(visit.petId, 1);
  });

  it("calls the duration cat's long still stretch a poop", () => {
    assert.equal(judge(lightVisit(16, 2, 30)).eliminationType, 'defecation');
  });

  it('finds no elimination when the duration cat left nothing', () => {
    const visit = judge(
      lightVisit(16, 2, 0).map((g, i, all) =>
        // The box settles a touch below where it started.
        i >= all.length - 5 * HZ ? g - 1 : g,
      ),
    );
    assert.equal(visit.eliminationType, 'no_elimination');
    assert.deepEqual(stillLabels(visit), [undefined]);
  });

  it('finds no elimination when the duration cat never left', () => {
    const visit = judge(lightVisit(16, 2, 30).slice(0, -5 * HZ));
    assert.equal(visit.wasteG, null);
    assert.equal(visit.eliminationType, 'no_elimination');
  });

  describe('with sway', () => {
    const swayCat = (rules = {}): CatCandidate => ({
      ...LIGHT_CAT,
      rules: { ...DURATION_CAT_RULES, with_sway: true, ...rules },
    });
    /** A still stretch with a slow (0.25 Hz) and a fast (2 Hz) wave. */
    const swaying = (
      stillS: number,
      [slowG, fastG]: [number, number],
      { wasteG = 30, catG = LIGHT_CAT.weightG } = {},
    ) => [
      ...Array.from({ length: 5 * HZ }, () => 0),
      ...movingCat(10, catG),
      ...Array.from({ length: stillS * HZ }, (_, i) => {
        const turn = (2 * Math.PI * i) / HZ;
        return (
          catG + slowG * Math.sin(0.25 * turn) + fastG * Math.sin(2 * turn)
        );
      }),
      ...movingCat(10, catG),
      ...Array.from({ length: 5 * HZ }, (_, i) => wasteG + 0.3 * Math.sin(i)),
    ];
    const SLOW: [number, number] = [8, 2];
    const FAST: [number, number] = [0.5, 8];
    const type = (weightsG: number[], cat = swayCat()) =>
      judge(weightsG, { cats: [HEAVY_CAT, cat] }).eliminationType;

    it('decides a squat near the longest pee by its sway', () => {
      assert.equal(type(swaying(9.5, SLOW)), 'defecation');
      assert.equal(type(swaying(11, FAST)), 'urination');
    });

    it('leaves the plain duration rule as it was', () => {
      assert.equal(type(swaying(9.5, SLOW), LIGHT_CAT), 'urination');
      assert.equal(type(swaying(11, FAST), LIGHT_CAT), 'defecation');
    });

    it('uses the longest pee where a squat is too short for sway', () => {
      assert.equal(type(swaying(5, SLOW)), 'urination');
      assert.equal(
        type(swaying(5, SLOW), swayCat({ longest_pee_s: 4 })),
        'defecation',
      );
    });

    it('finds no elimination when nothing was left, whatever the sway', () => {
      for (const waves of [SLOW, FAST]) {
        assert.equal(
          type(swaying(16, waves, { wasteG: -1 })),
          'no_elimination',
        );
      }
    });

    it('is only for the cat its weight matches', () => {
      const visit = judge(swaying(25, FAST, { catG: HEAVY_CAT.weightG }), {
        cats: [HEAVY_CAT, swayCat()],
      });
      assert.equal(visit.petId, HEAVY_CAT.petId);
      assert.equal(visit.analysis.pet?.rule, 'wobble');
      assert.equal(judge(swaying(16, SLOW)).petId, LIGHT_CAT.petId);
    });
  });

  describe('with the time before', () => {
    const cat = (rules = {}): CatCandidate => ({
      ...LIGHT_CAT,
      rules: { ...DURATION_CAT_RULES, with_time_before: true, ...rules },
    });
    const squatting = (beforeS: number, stillS: number, wasteG = 30) => [
      ...Array.from({ length: 5 * HZ }, () => 0),
      ...movingCat(beforeS, LIGHT_CAT.weightG),
      ...Array.from(
        { length: stillS * HZ },
        (_, i) => LIGHT_CAT.weightG + 2 * Math.sin(i),
      ),
      ...movingCat(10, LIGHT_CAT.weightG),
      ...Array.from({ length: 5 * HZ }, (_, i) => wasteG + 0.3 * Math.sin(i)),
    ];
    const type = (weightsG: number[], judged = cat()) =>
      judge(weightsG, { cats: [HEAVY_CAT, judged] }).eliminationType;

    it('decides a squat near the longest pee by the time before it', () => {
      for (const stillS of [8.5, 12]) {
        assert.equal(type(squatting(12, stillS)), 'urination');
        assert.equal(type(squatting(45, stillS)), 'defecation');
      }
    });

    it('leaves a plainly short or long squat to its length', () => {
      assert.equal(type(squatting(45, 6)), 'urination');
      assert.equal(type(squatting(12, 16)), 'defecation');
    });

    it('leaves the plain duration rule as it was', () => {
      assert.equal(type(squatting(45, 8.5), LIGHT_CAT), 'urination');
      assert.equal(type(squatting(12, 12), LIGHT_CAT), 'defecation');
    });

    it("goes by the cat's own range and time before", () => {
      const own = cat({ close_call_s: 5, long_before_s: 50 });
      assert.equal(type(squatting(55, 6), own), 'defecation');
      assert.equal(type(squatting(45, 6), own), 'urination');
      assert.equal(type(squatting(45, 14), own), 'urination');
      const narrow = cat({ close_call_s: 1 });
      assert.equal(type(squatting(45, 8.5), narrow), 'urination');
    });

    it('leaves sway out', () => {
      const both = cat({ with_sway: true });
      for (const [beforeS, stillS] of [
        [45, 6],
        [12, 9],
        [45, 9],
        [12, 16],
      ]) {
        const visit = squatting(beforeS, stillS);
        assert.equal(type(visit, both), type(visit));
      }
    });

    it('finds no elimination when nothing was left, whatever came before', () => {
      assert.equal(type(squatting(45, 9, -1)), 'no_elimination');
    });
  });

  it('judges the other cat by wobble', () => {
    const calm = judge(heavyVisit([{ stillS: 25, wobbleG: 2 }], 5));
    const restless = judge(heavyVisit([{ stillS: 25, wobbleG: 7 }], 5));
    assert.equal(calm.eliminationType, 'urination');
    assert.equal(calm.petId, 2);
    assert.equal(restless.eliminationType, 'defecation');
    assert.equal(restless.petId, 2);
  });

  it('treats several alike periods as one', () => {
    const visit = judge(
      heavyVisit(
        [
          { stillS: 12, wobbleG: 7 },
          { stillS: 12, wobbleG: 7 },
        ],
        5,
      ),
    );
    assert.deepEqual(stillLabels(visit), ['defecation', 'defecation']);
    assert.equal(visit.eliminationType, 'defecation');
  });

  it('labels each period of a mixed visit by its own wobble', () => {
    const visit = judge(
      heavyVisit(
        [
          { stillS: 12, wobbleG: 2 },
          { stillS: 12, wobbleG: 7 },
        ],
        5,
      ),
    );
    assert.deepEqual(stillLabels(visit), ['urination', 'defecation']);
    assert.equal(visit.eliminationType, 'both');
  });

  it('ignores a stretch that moves too much', () => {
    const at = (variance: number) => [
      { state: 'eliminating', start: 0, end: 100, variance },
    ];
    assert.equal(determineEliminationType(at(25), 4, 20), 'no_elimination');
    assert.equal(determineEliminationType(at(20), 4, 20), 'no_elimination');
    assert.equal(determineEliminationType(at(19.9), 4, 20), 'defecation');
    assert.equal(determineEliminationType(at(25), 4, null), 'defecation');
  });

  it('gives a stretch that moves too much no label', () => {
    const visit = judge(heavyVisit([{ stillS: 25, wobbleG: 7 }], 5), {
      box: { ...FIRMWARE_BOX_RULES, max_movement_g: 6 },
    });
    assert.equal(visit.eliminationType, 'no_elimination');
    assert.deepEqual(stillLabels(visit), [undefined]);
  });

  it('labels each period as the visit', () => {
    assert.deepEqual(stillLabels(judge(lightVisit(6.5, 7, 30))), ['urination']);
  });

  it('counts a stretch of exactly the longest pee as a pee', () => {
    // A stretch is found 0.7 s after it begins, once a second reads as still.
    const longest = judge(lightVisit(10.7, 2, 30));
    const longer = judge(lightVisit(10.8, 2, 30));
    const found = [longest, longer].map((visit) => {
      const still = visit.segments.filter((s) => s.state === 'eliminating');
      return still.map((s) => s.end - s.start);
    });
    assert.deepEqual(found, [[100], [101]]);
    assert.equal(longest.eliminationType, 'urination');
    assert.equal(longer.eliminationType, 'defecation');
  });

  it('counts still time in seconds at 7 Hz', () => {
    const at7Hz = (stillS: number) =>
      judge(
        visitTrace({
          catG: LIGHT_CAT.weightG,
          stillS,
          wobbleG: 2,
          wasteG: 30,
          hz: 7,
        }),
        { sampleRateHz: 7 },
      ).eliminationType;
    assert.equal(at7Hz(8), 'urination');
    assert.equal(at7Hz(13), 'defecation');
  });
});

describe('analyzeVisit brief still', () => {
  it('is a spell that would have counted had the visit left waste', () => {
    const visit = judge(lightVisit(4, 2, 0));
    assert.equal(visit.eliminationType, 'no_elimination');
    assert.deepEqual(stillLabels(visit), []);
    assert.equal(visit.briefStill, true);
  });

  it('is not one too short even with waste', () => {
    assert.equal(judge(lightVisit(2, 2, 0)).briefStill, false);
  });

  it('is not one long enough to count without waste', () => {
    const visit = judge(lightVisit(6, 2, 0));
    assert.equal(stillLabels(visit).length, 1);
    assert.equal(visit.briefStill, false);
  });

  it('is not one that counted, because the visit left waste', () => {
    const visit = judge(lightVisit(4, 2, 30));
    assert.equal(visit.eliminationType, 'urination');
    assert.equal(visit.briefStill, false);
  });

  it('goes by the still times of the box where the cat has none', () => {
    const heavy = (stillS: number) =>
      judge(
        visitTrace({ catG: HEAVY_CAT.weightG, stillS, wobbleG: 2, wasteG: 0 }),
      ).briefStill;
    assert.equal(heavy(4), false);
    assert.equal(heavy(6), true);
  });

  it('is no cat, when no cat was matched', () => {
    const visit = judge(
      visitTrace({ catG: 3000, stillS: 6, wobbleG: 2, wasteG: 0 }),
    );
    assert.equal(visit.petId, null);
    assert.equal(visit.briefStill, false);
  });
});

describe('analyzeVisit cat', () => {
  const heavyPee = heavyVisit([{ stillS: 25, wobbleG: 2 }], 5);

  it('uses the rule of the cat a person chose', () => {
    const visit = judge(heavyPee, { judgeAsPetId: 1 });
    assert.equal(visit.eliminationType, 'defecation');
    assert.equal(visit.petId, 2);
    assert.equal(visit.judgedAsPetId, 1);
    assert.deepEqual(visit.analysis, {
      rules_version: LITTERBOX_RULES_VERSION,
      box: FIRMWARE_BOX_RULES,
      pet: DURATION_CAT_RULES,
    });
  });

  it('uses the still times of the cat a person chose', () => {
    const shortStill = heavyVisit([{ stillS: 4, wobbleG: 2 }], 5);
    assert.equal(judge(shortStill).eliminationType, 'no_elimination');
    assert.equal(
      judge(shortStill, { judgeAsPetId: 1 }).eliminationType,
      'urination',
    );
  });

  it('falls back to the matched cat when the chosen one is unknown', () => {
    const visit = judge(heavyPee, { judgeAsPetId: 99 });
    assert.equal(visit.eliminationType, 'urination');
    assert.equal(visit.judgedAsPetId, 2);
  });

  it('matches nobody when no cat is near the weight', () => {
    const visit = judge(heavyPee, { cats: [LIGHT_CAT] });
    assert.equal(visit.petId, null);
    assert.equal(visit.judgedAsPetId, null);
    assert.equal(visit.catWeightG, null);
    assert.equal(visit.analysis.pet, null);
  });

  it('judges by the chosen cat when the weight matched none', () => {
    const visit = judge(heavyPee, { cats: [LIGHT_CAT], judgeAsPetId: 1 });
    assert.equal(visit.petId, null);
    assert.equal(visit.judgedAsPetId, 1);
    assert.deepEqual(visit.analysis.pet, DURATION_CAT_RULES);
  });

  it('gives a visit to the lowest pet id when two cats weigh the same', () => {
    const twin = { ...HEAVY_CAT, petId: 5 };
    assert.equal(judge(heavyPee, { cats: [twin, HEAVY_CAT] }).petId, 2);
    assert.equal(judge(heavyPee, { cats: [HEAVY_CAT, twin] }).petId, 2);
  });
});

describe('analyzeVisit weight', () => {
  /**
   * A visit with 25 s of movement each side of 6.5 s of stillness, over which
   * what the cat leaves builds up on the scale.
   */
  const depositingVisit = (wasteG: number) => {
    const stillFrom = 30 * HZ;
    const stillFor = 6.5 * HZ;
    const catLeaves = stillFrom + stillFor + 25 * HZ;
    return visitTrace({
      catG: LIGHT_CAT.weightG,
      stillS: 6.5,
      wobbleG: 7,
      wasteG,
      movingS: 25,
    }).map((g, i) => {
      if (i < stillFrom || i >= catLeaves) return g;
      return g + wasteG * Math.min(1, (i - stillFrom) / stillFor);
    });
  };
  const STEADIEST: LitterboxBoxRules = {
    ...FIRMWARE_BOX_RULES,
    cat_weight_method: 'steadiest',
  };
  /** The still stretch reads heavier than the time spent moving. */
  const heavySquat = (movingS: number) => {
    const from = (5 + movingS) * HZ;
    return visitTrace({
      catG: LIGHT_CAT.weightG,
      stillS: 6.5,
      wobbleG: 2,
      wasteG: 0,
      movingS,
    }).map((g, i) => (i >= from && i < from + 65 ? g + 90 : g));
  };
  const near = (got: number | null, want: number, within: number) =>
    assert.ok(
      got !== null && Math.abs(got - want) <= within,
      `${got} g is not within ${within} g of ${want} g`,
    );

  it('averages over the visit', () => {
    near(judge(depositingVisit(30)).catWeightG, 5500, 10);
    near(judge(heavySquat(25)).catWeightG, 5500, 15);
  });

  it('takes the steadiest stretch when the box asks for it', () => {
    near(judge(heavySquat(25), { box: STEADIEST }).catWeightG, 5590, 15);
  });

  it('falls back to the steadiest stretch on a short visit', () => {
    near(judge(heavySquat(10)).catWeightG, 5590, 15);
  });

  it('does not count what the cat left as its weight', () => {
    near(judge(depositingVisit(200)).catWeightG, 5500, 15);
  });

  it('has no weight when the cat was partly held off the box', () => {
    const longVisit = depositingVisit(30);
    const lowFrom = 8 * HZ;
    const lowSamples = Math.round(longVisit.length / 3);
    const heldOff = longVisit.map((g, i) =>
      i >= lowFrom && i < lowFrom + lowSamples ? g - 1500 : g,
    );
    const visit = judge(heldOff);
    assert.equal(visit.petId, 1);
    assert.equal(visit.catWeightG, null);
  });
});

describe('averageCatWeight', () => {
  const average = (weightsG: number[], preEntryG = 0, hz = HZ) =>
    averageCatWeight({
      weightsG,
      hz,
      periods: [{ state: 'occupied', start: 0, end: weightsG.length }],
      preEntryG,
      wasteG: 0,
    });
  const held = (seconds: number, grams: number, hz = HZ) =>
    Array.from({ length: seconds * hz }, () => grams);

  it('weighs the cat from what was on the box first', () => {
    assert.deepEqual(average(held(50, 5990), 490), {
      method: 'average',
      weightG: 5500,
    });
  });

  it('ignores a few seconds with part of the weight held off', () => {
    assert.deepEqual(average([...held(46, 5500), ...held(4, 4000)]), {
      method: 'average',
      weightG: 5500,
    });
  });

  it('needs 40 s on the box', () => {
    assert.equal(average(held(40, 5500)).method, 'average');
    assert.equal(average(held(39, 5500)).method, 'too_short');
  });

  it('needs 40 s on the box at 7 Hz too', () => {
    const at7Hz = (seconds: number) =>
      average(held(seconds, 5500, 7), 0, 7).method;
    assert.equal(at7Hz(40), 'average');
    assert.equal(at7Hz(39), 'too_short');
  });
});
