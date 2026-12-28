import {
  closeSquatLimits,
  isCloseSquat,
  longestSquat,
  type LitterboxAnalysisRecord,
  type LitterboxAnalysisStatePeriod,
  type LitterboxBoxRules,
  type LitterboxPetRules,
  type LitterboxUseEliminationType,
} from 'shared';

import { persistedLitterboxSegments } from '../devices/providers/esphome/persistedLitterboxSegments.ts';
import {
  StateAnalyzer,
  determineEliminationType,
  periodEliminationType,
  type StatePeriod,
  type StateResult,
  type StillTimes,
} from '../devices/providers/esphome/StateAnalyzer.ts';
import { averageCatWeight } from './averageCatWeight.ts';
import { slowSway } from './slowSway.ts';

/** Goes up whenever a code change can alter a verdict under the same rules. */
export const LITTERBOX_RULES_VERSION = 3;

export interface CatCandidate {
  petId: number;
  weightG: number;
  rules: LitterboxPetRules;
}

export interface VisitAnalysis {
  petId: number | null; // the cat its weight matched
  judgedAsPetId: number | null; // whose rule was used
  eliminationType: LitterboxUseEliminationType;
  catWeightG: number | null;
  wasteG: number | null;
  preEntryG: number;
  segments: LitterboxAnalysisStatePeriod[];
  /** The cat held still only as long as counts when a visit left waste. */
  briefStill: boolean;
  analysis: LitterboxAnalysisRecord;
}

/**
 * Judges one visit from its weight trace: which cat, pee or poop, which weight.
 * With `judgeAsPetId`, a pet already known by other means than this trace, that
 * cat's rule and still times apply whatever the weight matched; an id not among
 * `cats` counts as no choice.
 */
export function analyzeVisit(input: {
  weightsG: number[];
  sampleRateHz: number;
  cats: CatCandidate[];
  box: LitterboxBoxRules;
  judgeAsPetId?: number | null;
  /** What a visit left whose trace ends with the cat still inside. */
  laterWasteG?: number;
}): VisitAnalysis {
  const { weightsG, sampleRateHz, cats, box, judgeAsPetId, laterWasteG } =
    input;
  // The analyzer's cat index is into the ascending weights, and equal weights
  // go to the first, so ties are ordered by pet id.
  const byWeight = cats
    .filter((cat) => cat.weightG > 0)
    .sort((a, b) => a.weightG - b.weightG || a.petId - b.petId);
  const chosen = cats.find((cat) => cat.petId === judgeAsPetId);
  const judgedAs = (catIndex: number): CatCandidate | undefined =>
    chosen ?? byWeight[catIndex];

  const analyze = (timesFor: (catIndex: number) => StillTimes) =>
    new StateAnalyzer(
      byWeight.map((cat) => cat.weightG),
      sampleRateHz,
      { mergeGapSeconds: box.merge_gap_s, stillTimesFor: timesFor },
    ).processEvent(weightsG);
  const timesFor = (catIndex: number) =>
    stillTimes(box, judgedAs(catIndex)?.rules);
  const heldStill = ({ periods }: StateResult) =>
    periods.some(({ state }) => state === 'eliminating');

  const result = analyze(timesFor);

  const matched: CatCandidate | undefined = byWeight[result.detectedCatIndex];
  const judged = judgedAs(result.detectedCatIndex);
  const { eliminationType, label } =
    judged?.rules.rule === 'duration'
      ? judgeByDuration(
          laterWasteG === undefined
            ? result
            : { ...result, wasteG: laterWasteG },
          judged.rules,
          weightsG,
          sampleRateHz,
        )
      : judgeByWobble(result, box);

  return {
    petId: matched?.petId ?? null,
    judgedAsPetId: judged?.petId ?? null,
    eliminationType,
    catWeightG: catWeight(result, weightsG, sampleRateHz, box),
    wasteG: result.wasteG,
    preEntryG: result.preEntryG,
    segments: persistedLitterboxSegments(result.periods, label),
    briefStill:
      matched !== undefined &&
      !heldStill(result) &&
      heldStill(
        analyze((catIndex) => {
          const { minStillWithWasteS } = timesFor(catIndex);
          return { minStillS: minStillWithWasteS, minStillWithWasteS };
        }),
      ),
    analysis: {
      rules_version: LITTERBOX_RULES_VERSION,
      box,
      pet: judged?.rules ?? null,
    },
  };
}

function stillTimes(
  box: LitterboxBoxRules,
  pet: LitterboxPetRules | undefined,
): StillTimes {
  return {
    minStillS: pet?.min_still_s ?? box.min_still_s,
    minStillWithWasteS:
      pet?.min_still_with_waste_s ?? box.min_still_with_waste_s,
  };
}

interface Judgement {
  eliminationType: LitterboxUseEliminationType;
  label: (period: StatePeriod) => 'urination' | 'defecation' | undefined;
}

function judgeByWobble(result: StateResult, box: LitterboxBoxRules): Judgement {
  const { wobble_threshold_g, max_movement_g } = box;
  return {
    eliminationType: determineEliminationType(
      result.periods,
      wobble_threshold_g,
      max_movement_g,
    ),
    label: (period) =>
      periodEliminationType(period, wobble_threshold_g, max_movement_g),
  };
}

/**
 * Above 0 is a poop: the longer the squat, the less slow sway makes it one. At
 * 10 s the limit is a sway of 0.87. A linear SVM (C = 1) fitted on 21 pees and
 * 37 poops of one cat, most of them labelled by the 10 s rule, not by a person.
 */
const swayScore = (stillS: number, sway: number) =>
  -8.74232 + 3.8702 * Math.log(stillS) + 1.20504 * Math.log(sway);

/**
 * The longest still period decides, for a cat that moves as much in a pee as in
 * a poop. Ported from the firmware's `classify_by_duration`. `with_sway` lets
 * its slow sway decide too, where the squat is long enough to measure that.
 * `with_time_before` lets the time in the box before it decide a close one.
 */
function judgeByDuration(
  result: StateResult,
  rules: LitterboxPetRules,
  weightsG: number[],
  hz: number,
): Judgement {
  const samples = (p: StatePeriod) => p.end - p.start;
  const [longest] = result.periods
    .filter((p) => p.state === 'eliminating')
    .sort((a, b) => samples(b) - samples(a));
  if ((result.wasteG ?? 0) <= 0 || !longest) {
    return { eliminationType: 'no_elimination', label: () => undefined };
  }
  const squat = longestSquat(result.periods, hz);
  const limits = closeSquatLimits(rules);
  if (rules.with_time_before && squat && isCloseSquat(squat.stillS, limits)) {
    const type =
      squat.beforeS > limits.longBeforeS ? 'defecation' : 'urination';
    return { eliminationType: type, label: () => type };
  }
  const sway =
    rules.with_sway && !rules.with_time_before
      ? slowSway(weightsG, longest, hz)
      : null;
  const isPoop =
    sway === null
      ? samples(longest) > Math.round(rules.longest_pee_s * hz)
      : swayScore(samples(longest) / hz, sway) > 0;
  const type = isPoop ? 'defecation' : 'urination';
  return { eliminationType: type, label: () => type };
}

/** Null when there is none to trust. */
function catWeight(
  result: StateResult,
  weightsG: number[],
  hz: number,
  box: LitterboxBoxRules,
): number | null {
  const steadiestG = result.catWeight > 0 ? result.catWeight : null;
  if (box.cat_weight_method === 'steadiest') return steadiestG;
  if (result.detectedCatIndex < 0) return null;

  const average = averageCatWeight({
    weightsG,
    hz,
    periods: result.periods,
    preEntryG: result.preEntryG,
    wasteG: result.wasteG ?? 0,
  });
  if (average.method === 'rejected') return null;
  return average.method === 'average' ? average.weightG : steadiestG;
}
