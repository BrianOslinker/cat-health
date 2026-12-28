import type {
  DecodedLitterboxRawData,
  DecodedLitterboxVisitFrame,
  LitterboxMaintenanceEventTypeDTO,
  LitterboxVisitBox,
} from 'shared';

import type { VisitAnalysis } from './analyzeVisit.ts';

/** The box verdicts that make a record maintenance, not a visit. */
export const MAINTENANCE_KINDS: Record<
  string,
  LitterboxMaintenanceEventTypeDTO
> = {
  scoop: 'scoop',
  deep_clean: 'deep_clean',
  top_up: 'litter_addition',
  lifted: 'lifted',
};

/** The firmware's `lid_tolerance`. */
const LID_TOLERANCE_G = 30;

/**
 * Whether a trace is one to judge as a visit. A trace with no device record
 * carries nothing that says otherwise.
 */
export function shouldJudge(decoded: DecodedLitterboxRawData): boolean {
  const trailer = decoded.deviceVisit?.trailer;
  if (!trailer) return true;
  return (
    trailer.long_enough &&
    !trailer.continued &&
    trailer.visit !== null &&
    trailer.stored >= trailer.samples &&
    !trailer.box.low_end &&
    !(trailer.box.kind in MAINTENANCE_KINDS)
  );
}

/**
 * The waste to store for a visit, in whole grams: what the analysis found, or
 * the last reading where the scale never settled, less what the box says was
 * not waste.
 */
export function storedWasteG(input: {
  analysis: Pick<VisitAnalysis, 'wasteG' | 'preEntryG'>;
  lastWeightG: number;
  box?: LitterboxVisitBox;
}): number {
  const { analysis, lastWeightG, box } = input;
  const { preEntryG } = analysis;
  const lidDeltaG = box?.lid_delta ?? 0;
  // A lid that moved before the cat got in was already under the visit's
  // starting level. Ported from the firmware's `lid_before_cat`.
  const lidBeforeCat =
    preEntryG * lidDeltaG > 0 &&
    Math.abs(preEntryG) >= Math.abs(lidDeltaG) - LID_TOLERANCE_G;

  const wasteG =
    (analysis.wasteG ?? lastWeightG - preEntryG) -
    (lidBeforeCat ? 0 : lidDeltaG) -
    (box?.recovered_g ?? 0);
  return Math.round(Math.max(0, wasteG));
}

/**
 * A cat still on the scale when the device closed its record leaves the waste
 * unknown until the record that continues this one arrives.
 */
export function catStillInside(frame: DecodedLitterboxVisitFrame): boolean {
  const catG = smallestCatWeightG(frame.trailer.config.cat_weights);
  return catG !== null && frame.weights[frame.weights.length - 1] > 0.5 * catG;
}

/**
 * The waste to judge a stored visit by where its own trace can't show it: the
 * cat was still inside, and what it left came with a later record.
 */
export function laterWasteG(
  decoded: DecodedLitterboxRawData,
  storedWasteG: number | undefined,
): number | undefined {
  return decoded.deviceVisit && catStillInside(decoded.deviceVisit)
    ? storedWasteG
    : undefined;
}

/** Smallest configured cat, in grams; null when the device knows no cats. */
function smallestCatWeightG(catWeightsKg: number[]): number | null {
  const known = catWeightsKg.filter((kg) => kg > 0);
  return known.length ? Math.min(...known) * 1000 : null;
}
