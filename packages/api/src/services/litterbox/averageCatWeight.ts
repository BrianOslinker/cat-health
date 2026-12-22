import {
  sortedMedian,
  type StatePeriod,
} from '../devices/providers/esphome/StateAnalyzer.ts';

/** Less settled time than this says too little about the cat's weight. */
const MIN_SETTLED_S = 40;

/** A mean this far from the median means weight was held off the box. */
const MAX_MEAN_TO_MEDIAN_G = 100;

const TRIM_FRACTION = 0.1; // off each end

/**
 * The cat's weight over all its time on the box, ported from the firmware's
 * `inbox_average`: a trimmed mean of 1 s medians. A cat sits off centre while it
 * squats and corner cells disagree, so one posture reads heavy or light.
 */
export function averageCatWeight(input: {
  weightsG: number[];
  hz: number;
  periods: StatePeriod[];
  preEntryG: number;
  wasteG: number;
}):
  | { method: 'average'; weightG: number }
  | { method: 'too_short' }
  | { method: 'rejected' } {
  const { weightsG, hz, periods, preEntryG } = input;
  const windowSize = Math.max(1, Math.round(hz));
  const depositedAt = depositShare(periods);
  const depositG = Math.max(0, input.wasteG);

  let settled = 0;
  const medians: number[] = [];
  for (const { state, start, end } of periods) {
    if (state !== 'occupied' && state !== 'eliminating') continue;
    const last = Math.min(end, weightsG.length);
    for (let from = Math.max(start, 0); from < last; from += windowSize) {
      const catG = weightsG
        .slice(from, Math.min(from + windowSize, last))
        .map((g, j) => g - preEntryG - depositG * depositedAt(from + j));
      settled += catG.length;
      if (catG.length < Math.floor(windowSize / 2)) continue;
      medians.push(sortedMedian(catG.sort((a, b) => a - b)));
    }
  }
  if (settled < MIN_SETTLED_S * hz || medians.length === 0) {
    return { method: 'too_short' };
  }

  medians.sort((a, b) => a - b);
  const trim = Math.floor(medians.length * TRIM_FRACTION);
  const kept = medians.slice(trim, medians.length - trim);
  const meanG = kept.reduce((sum, g) => sum + g, 0) / kept.length;
  if (Math.abs(meanG - sortedMedian(medians)) > MAX_MEAN_TO_MEDIAN_G) {
    return { method: 'rejected' };
  }
  return { method: 'average', weightG: meanG };
}

/**
 * How much of the waste is on the scale at a sample, from 0 to 1. It builds up
 * evenly from the first still period's start to the last one's end.
 */
function depositShare(periods: StatePeriod[]): (sample: number) => number {
  const still = periods.filter((p) => p.state === 'eliminating');
  if (still.length === 0) return () => 0;
  const start = still[0].start;
  const end = still[still.length - 1].end;
  return (sample) => Math.min(1, Math.max(0, (sample - start) / (end - start)));
}
