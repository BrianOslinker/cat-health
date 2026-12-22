import {
  periodInteriorWeights,
  type LitterboxUseEliminationType,
} from 'shared';

/** Urination vs defecation split from eliminating-period variance (server-only). */
export const URINATION_VARIANCE_THRESHOLD_G = 4;

/** From this much on, the visit counts as having left waste. */
const WASTE_LEFT_G = 10;

/**
 * A garbled reading sits further than `GLITCH_G` from the mean of its two
 * neighbours while they agree within `GLITCH_PAIR_G`. A cat's jolt spans
 * several samples.
 */
const GLITCH_G = 250;
const GLITCH_PAIR_G = 40;

/**
 * What sat on the box before the cat: a level spreading less than
 * `PRE_ENTRY_STILL_G` over 1 s, held for `PRE_ENTRY_HOLD_S`. The cap keeps
 * part of a cat's weight, resting on the rim, from passing for one. Beyond it,
 * a level held for `PRE_ENTRY_LITTER_HOLD_S` is fresh litter: the stillest cat
 * on record managed 11 s. Same rule as the box's `track_pre_entry`.
 */
const PRE_ENTRY_STILL_G = 2;
const PRE_ENTRY_HOLD_S = 3;
const PRE_ENTRY_MAX_G = 600;
const PRE_ENTRY_LITTER_HOLD_S = 12;

// --- State analyzer (plateau detection for accurate cat weight and elimination type) ---

export interface StatePeriod {
  state: string;
  start: number;
  end: number;
  variance?: number;
}

/** How long a cat must hold still for it to count as eliminating. */
export interface StillTimes {
  minStillS: number;
  minStillWithWasteS: number; // applies when the visit left waste
}

interface AnalyzerOptions {
  minEliminationSeconds?: number;
  rmsWindowSamples?: number;
  mergeGapSeconds?: number;
  stillTimesFor?: (catIndex: number) => StillTimes;
}

export interface StateResult {
  state: string;
  catWeight: number; // stable ELIMINATING mean, 0 if never stable (trendline only)
  /**
   * What the cat left: null when the scale never settled after it. Keeps the
   * earlier value when a cat leaves for longer than the re-entry window,
   * returns, and is still on the box when the trace ends.
   */
  wasteG: number | null;
  preEntryG: number; // what sat on the box before the cat, from the tare
  periods: StatePeriod[];
  detectedCatIndex: number; // index into knownCatWeights, -1 = unknown
  catPresence: number[]; // per-cat sample counts in OCCUPIED+ELIMINATING
}

export type StateTransition = { from: string; to: string; index: number };

export class Ring {
  private buf: number[];
  private i = 0;
  private filled = 0;
  private n: number;

  constructor(n: number) {
    this.buf = new Array(n).fill(0);
    this.n = n;
  }

  push(x: number): void {
    this.buf[this.i] = x;
    this.i = (this.i + 1) % this.n;
    this.filled = Math.min(this.filled + 1, this.n);
  }

  mean(): number {
    if (!this.filled) return 0;
    let s = 0;
    for (let k = 0; k < this.filled; k++) s += this.buf[k];
    return s / this.filled;
  }

  variance(): number {
    if (this.filled < 2) return 0;
    const m = this.mean();
    let s = 0;
    for (let k = 0; k < this.filled; k++) {
      const d = this.buf[k] - m;
      s += d * d;
    }
    return s / (this.filled - 1);
  }

  median(): number {
    return this.filled ? sortedMedian(this.toArray().sort((a, b) => a - b)) : 0;
  }

  every(fn: (v: number) => boolean): boolean {
    return this.buf.every(fn);
  }

  first(): number | undefined {
    return this.filled ? this.buf[0] : undefined;
  }

  last(): number | undefined {
    return this.filled ? this.buf[(this.i + this.n - 1) % this.n] : undefined;
  }

  size(): number {
    return this.filled;
  }

  toArray(): number[] {
    const result: number[] = [];
    for (let k = 0; k < this.filled; k++) {
      result.push(this.buf[k]);
    }
    return result;
  }
}

export class StateAnalyzer {
  private states = {
    EMPTY: 'empty',
    ENTERING: 'entering',
    OCCUPIED: 'occupied',
    ELIMINATING: 'eliminating',
    GAP: 'gap',
    ENDED: 'ended',
  };

  private hz: number;
  private varStable = Math.sqrt(250);
  private stableMergeGap: number;
  private entryDeltaMin = 1200;
  private entryDeltaFrac = 0.22;
  private presenceFrac = 0.28;
  private exitHold = 6;
  private reentryWindow: number;
  private maxSession: number;
  private knownPresenceTol = 0.1;
  private windowSize: number;
  private stillTimesFor: (catIndex: number) => StillTimes;
  private preEntryHold: number;
  private preEntryLitterHold: number;
  private rmsWindowSamples: number;

  private currentState = this.states.EMPTY;
  private knownCatWeights: number[];
  private window: Ring;
  private weightHistory: Ring;
  private meanHistory = new Ring(3);
  private previousReadings: number[] = []; // up to two, newest last
  private preEntryWindow: Ring;
  private preEntryStillCnt = 0;
  private preEntryG = 0;
  private catSeen = false;
  private exitBelowCnt = 0;
  private gapCnt = 0;
  private stableCnt = 0;
  private sessionActive = false;
  private sessionStartSample = 0;
  private currentSample = 0;
  private stateEnteredSample = 0; // not backdated, unlike a transition's index
  private wasteG: number | null = null;
  private catWeight = 0;
  private elimSum = 0;
  private elimCount = 0;
  private bestElimWeight = 0;
  private bestElimDur = 0;
  private catPresence: number[] = [];
  private transitions: StateTransition[] = [];

  /**
   * `hz` sizes every time-based tuning window (smoothing ring, merge gaps,
   * re-entry window, session cap, per-window RMS). Production passes each
   * visit's true measured rate (~6.6–7.3Hz, from `deriveLitterboxSampleRateHz`);
   * the default of 10 is the legacy assumption kept for synthetic 10Hz streams.
   *
   * `opts` exposes the classification-adjacent windows for tuning studies:
   * `minEliminationSeconds` demotes shorter eliminating periods to occupied;
   * `rmsWindowSamples` (default `round(hz)`) sizes the windows whose median
   * RMS becomes `period.variance` — the value the urination / defecation
   * threshold is compared against. `mergeGapSeconds` is the longest movement
   * that leaves the still stretches around it one period. `stillTimesFor`
   * replaces `minEliminationSeconds` with times for the cat that was found:
   * its index into the ascending known weights, -1 for no match.
   *
   * Defaults re-tuned 2026-08-19 for true-hz operation (n=1818 fixture
   * sweep, `test/tuneTrueHzThresholds.ts`): demotion 8s (was an effective
   * ~6.85s: 50 samples believed to be 5s at 10Hz), threshold unchanged at
   * 4g. True-hz metrics vs the old hz=10 baseline: elim accuracy 0.9208
   * (tie), bout P/R/F1 0.930/0.992/0.960 vs 0.925/0.990/0.956.
   */
  constructor(knownCatWeights?: number[], hz = 10, opts?: AnalyzerOptions) {
    this.hz = hz;
    this.stableMergeGap = (opts?.mergeGapSeconds ?? 1.5) * hz;
    this.reentryWindow = 15 * hz;
    // Runaway guard only — NOT a clinical judgment; this number has been
    // teeter-tottered before, so the evidence is pinned here: a real cat sat
    // 50+ minutes during a UTI bout (recorded 2026-08), and 10 minutes
    // silently truncated analysis of exactly those visits (raw_data is never
    // capped — only what processSample looks at). 60 min matches the longest
    // sessions the activity sensor produces. Benchmark-gated on the n=1818
    // fixture set before/after; see analyzerSmoke MAX_SESSION test.
    this.maxSession = 60 * 60 * hz;
    this.windowSize = Math.max(2, Math.round(hz));
    this.preEntryHold = Math.round(PRE_ENTRY_HOLD_S * hz);
    this.preEntryLitterHold = Math.round(PRE_ENTRY_LITTER_HOLD_S * hz);
    const minStillS = opts?.minEliminationSeconds ?? 8;
    this.stillTimesFor =
      opts?.stillTimesFor ??
      (() => ({ minStillS, minStillWithWasteS: minStillS }));
    this.rmsWindowSamples =
      opts?.rmsWindowSamples ?? Math.max(1, Math.round(hz));
    this.window = new Ring(this.windowSize);
    this.weightHistory = new Ring(this.windowSize);
    this.preEntryWindow = new Ring(this.windowSize);
    this.knownCatWeights =
      knownCatWeights && knownCatWeights.length
        ? knownCatWeights.slice().sort((a, b) => a - b)
        : [];
  }

  processSample(reading: number, index: number): void {
    if (
      this.sessionActive &&
      index - this.sessionStartSample > this.maxSession
    ) {
      return;
    }
    this.currentSample = index;
    const steadied = this.dropGlitch(reading);
    this.trackPreEntry(steadied);
    const weight = steadied - this.preEntryG;
    this.window.push(weight);
    this.weightHistory.push(weight);
    const mean1s = this.window.mean();
    this.meanHistory.push(mean1s);
    const var10sample = Math.sqrt(this.weightHistory.variance());
    const stableNow = var10sample > 0 && var10sample < this.varStable;

    const entryDelta = this.entryThreshold();
    const presenceThreshold =
      this.catWeight > 0 ? this.catWeight * this.presenceFrac : entryDelta;

    switch (this.currentState) {
      case this.states.EMPTY: {
        if (mean1s > entryDelta) {
          this.startSession();
          this.transitionTo(this.states.ENTERING);
        }
        break;
      }
      case this.states.ENTERING: {
        if (!this.confirmPresence(mean1s)) {
          if (mean1s < 0.5 * this.entryThreshold()) {
            this.transitionTo(this.states.GAP, this.windowSize / 2);
          }
          break;
        }
        if (
          this.meanHistory.variance() < 10 &&
          this.meanHistory.every((m) => this.nearKnownCatWeight(m))
        ) {
          this.transitionTo(this.states.OCCUPIED, this.windowSize / 2);
        } else {
          this.stableCnt = 0;
        }
        break;
      }
      case this.states.OCCUPIED: {
        const ciOccupied = this.closestKnownCat(mean1s);
        if (ciOccupied >= 0) this.catPresence[ciOccupied]++;
        if (stableNow) {
          if (this.nearKnownCatWeight(mean1s)) {
            this.transitionTo(this.states.ELIMINATING);
          }
        }
        if (weight < entryDelta) {
          this.transitionTo(this.states.GAP, this.windowSize);
          this.exitBelowCnt = 0;
          break;
        }
        if (this.catWeight > 0 && this.catWeight - mean1s > presenceThreshold) {
          this.exitBelowCnt++;
          if (this.exitBelowCnt >= this.exitHold) {
            this.exitBelowCnt = 0;
            this.gapCnt = 0;
            this.transitionTo(this.states.ENTERING, this.windowSize);
          }
        } else {
          this.exitBelowCnt = 0;
        }
        break;
      }
      case this.states.ELIMINATING: {
        const ciElim = this.closestKnownCat(mean1s);
        if (ciElim >= 0) this.catPresence[ciElim]++;
        if (stableNow) {
          this.stableCnt++;
          this.elimSum += mean1s;
          this.elimCount++;
          this.catWeight = this.elimSum / this.elimCount;
        } else {
          if (this.elimCount > this.bestElimDur) {
            this.bestElimDur = this.elimCount;
            this.bestElimWeight = this.elimSum / this.elimCount;
          }
          this.elimSum = 0;
          this.elimCount = 0;
          this.stableCnt = 0;
          this.transitionTo(this.states.OCCUPIED);
        }
        if (this.catWeight > 0 && this.catWeight - mean1s > presenceThreshold) {
          this.exitBelowCnt++;
          if (this.exitBelowCnt >= this.exitHold) {
            this.exitBelowCnt = 0;
            this.gapCnt = 0;
            this.transitionTo(this.states.GAP);
          }
        } else {
          this.exitBelowCnt = 0;
        }
        break;
      }
      case this.states.GAP: {
        this.gapCnt++;
        if (mean1s > entryDelta) {
          if (stableNow) {
            if (this.nearKnownCatWeight(mean1s)) {
              this.transitionTo(this.states.ELIMINATING);
            }
          } else {
            this.transitionTo(this.states.ENTERING);
          }
        } else if (this.gapCnt > this.reentryWindow) {
          this.wasteG = this.window.median();
          return;
        }
        break;
      }
      case this.states.ENDED: {
        return;
      }
    }
  }

  /**
   * The previous reading, or its neighbours' mean where it was garbled. A
   * reading can only be judged once the next is in, hence one sample late.
   */
  private dropGlitch(reading: number): number {
    const [older, previous] =
      this.previousReadings.length === 2
        ? this.previousReadings
        : [undefined, this.previousReadings[0]];
    this.previousReadings = [...this.previousReadings, reading].slice(-2);
    if (previous === undefined) return reading;
    if (older === undefined) return previous;
    const neighbours = (older + reading) / 2;
    const garbled =
      Math.abs(reading - older) <= GLITCH_PAIR_G &&
      Math.abs(previous - neighbours) > GLITCH_G;
    return garbled ? neighbours : previous;
  }

  private trackPreEntry(weight: number): void {
    if (this.catSeen) return;
    this.preEntryWindow.push(weight);
    if (
      this.preEntryWindow.size() < this.windowSize ||
      Math.sqrt(this.preEntryWindow.variance()) >= PRE_ENTRY_STILL_G
    ) {
      this.preEntryStillCnt = 0;
      return;
    }
    this.preEntryStillCnt++;
    const level = this.preEntryWindow.mean();
    const hold =
      Math.abs(level) <= PRE_ENTRY_MAX_G
        ? this.preEntryHold
        : this.preEntryLitterHold;
    if (this.preEntryStillCnt >= hold) this.preEntryG = level;
  }

  private closestKnownCat(
    val: number,
    tolFrac = this.knownPresenceTol,
  ): number {
    let best = -1;
    let minDiff = 1e9;
    for (let i = 0; i < this.knownCatWeights.length; i++) {
      const w = this.knownCatWeights[i];
      if (w > 0) {
        const diff = Math.abs(val - w);
        if (diff <= w * tolFrac && diff < minDiff) {
          minDiff = diff;
          best = i;
        }
      }
    }
    return best;
  }

  private postProcessTransitions(
    stillTimes: StillTimes,
    wasteG: number | null,
  ): StatePeriod[] {
    if (!this.transitions.length) return [];

    let initialPeriods: StatePeriod[] = [];
    for (let i = 0; i < this.transitions.length; i++) {
      const currentTransition = this.transitions[i];
      const start = i === 0 ? this.sessionStartSample : currentTransition.index;
      const end = this.transitions[i + 1]
        ? this.transitions[i + 1].index
        : this.currentSample;
      initialPeriods.push({ state: currentTransition.to, start, end });
    }

    initialPeriods = initialPeriods.filter(
      (p) => p.state !== this.states.EMPTY && p.end > p.start,
    );

    for (let i = 1; i < initialPeriods.length - 1; i++) {
      const prev = initialPeriods[i - 1];
      const curr = initialPeriods[i];
      const next = initialPeriods[i + 1];
      if (
        prev.state === this.states.ELIMINATING &&
        curr.state === this.states.OCCUPIED &&
        next.state === this.states.ELIMINATING &&
        curr.end - curr.start < this.stableMergeGap &&
        prev.end - prev.start >= this.hz &&
        next.end - next.start >= this.hz
      ) {
        prev.end = next.end;
        initialPeriods.splice(i, 2);
        i--;
      }
    }

    // The shorter time applies with waste, whichever of the two it is.
    const minStillS =
      wasteG !== null && wasteG >= WASTE_LEFT_G
        ? Math.min(stillTimes.minStillS, stillTimes.minStillWithWasteS)
        : stillTimes.minStillS;
    const minEliminationDuration = Math.round(minStillS * this.hz);
    initialPeriods.forEach((p) => {
      if (
        p.state === this.states.ELIMINATING &&
        p.end - p.start < minEliminationDuration
      ) {
        p.state = this.states.OCCUPIED;
      }
    });

    if (initialPeriods.length === 0) return [];

    const mergedPeriods: StatePeriod[] = [{ ...initialPeriods[0] }];
    for (let i = 1; i < initialPeriods.length; i++) {
      const currentPeriod = initialPeriods[i];
      const lastMergedPeriod = mergedPeriods[mergedPeriods.length - 1];
      if (currentPeriod.state === lastMergedPeriod.state) {
        lastMergedPeriod.end = currentPeriod.end;
      } else {
        mergedPeriods.push({ ...currentPeriod });
      }
    }
    return mergedPeriods;
  }

  private getSessionSummary(): StateResult {
    let bestW = this.bestElimWeight;
    if (this.elimCount > this.bestElimDur && this.elimCount > 0) {
      bestW = this.elimSum / this.elimCount;
    }

    let detectedCatIndex = -1;
    let bestCount = 0;
    for (let i = 0; i < this.catPresence.length; i++) {
      if (this.catPresence[i] > bestCount) {
        bestCount = this.catPresence[i];
        detectedCatIndex = i;
      }
    }

    const wasteG = this.settledWaste();

    return {
      state: this.states.ENDED,
      catWeight: bestW > 0 ? bestW : this.catWeight,
      wasteG,
      preEntryG: this.preEntryG,
      periods: this.postProcessTransitions(
        this.stillTimesFor(detectedCatIndex),
        wasteG,
      ),
      detectedCatIndex,
      catPresence: [...this.catPresence],
    };
  }

  /**
   * What the scale settled on after the cat, from the last second's median so
   * one garbled reading can't swing it. A trace usually ends well inside the
   * re-entry window, so a second in the gap is enough. With no cat to measure
   * from, it is relative to the tare.
   */
  private settledWaste(): number | null {
    const settled =
      this.currentState === this.states.GAP &&
      this.currentSample - this.stateEnteredSample >= this.windowSize;
    const wasteG = settled ? this.window.median() : this.wasteG;
    if (wasteG === null || this.catSeen) return wasteG;
    return wasteG + this.preEntryG;
  }

  processEvent(weights: number[]): StateResult {
    this.reset();
    for (let i = 0; i < weights.length; i++) {
      this.processSample(weights[i], i);
    }
    const result = this.getSessionSummary();
    result.periods.forEach((period) => {
      const periodWeights = periodInteriorWeights(
        weights,
        period.start,
        period.end,
      );
      period.variance = eliminatingPeriodMotionMetric(
        periodWeights,
        this.rmsWindowSamples,
      );
    });
    return result;
  }

  private entryThreshold(): number {
    const minKnown = this.knownCatWeights.length ? this.knownCatWeights[0] : 0;
    const frac = minKnown
      ? Math.max(this.entryDeltaMin, minKnown * this.entryDeltaFrac)
      : this.entryDeltaMin;
    return frac;
  }

  private startSession(): void {
    this.sessionActive = true;
    this.sessionStartSample = this.currentSample;
    this.catWeight = 0;
    this.elimSum = 0;
    this.elimCount = 0;
    this.bestElimWeight = 0;
    this.bestElimDur = 0;
    this.catPresence = new Array(this.knownCatWeights.length).fill(0);
    this.exitBelowCnt = 0;
    this.gapCnt = 0;
    this.stableCnt = 0;
    this.transitions = [];
  }

  private transitionTo(newState: string, offset?: number): void {
    if (this.currentState !== newState) {
      if (
        newState === this.states.OCCUPIED ||
        newState === this.states.ELIMINATING
      ) {
        this.catSeen = true;
      }
      if (this.sessionActive && newState === this.states.EMPTY) {
        this.currentState = newState;
        this.endSession();
        return;
      }
      this.transitions.push({
        from: this.currentState,
        to: newState,
        index: this.currentSample - (offset || 0),
      });
      this.currentState = newState;
      this.stateEnteredSample = this.currentSample;
    }
  }

  private nearKnownCatWeight(
    delta: number,
    tolFrac = this.knownPresenceTol,
  ): boolean {
    if (!this.knownCatWeights.length) return false;
    for (let i = 0; i < this.knownCatWeights.length; i++) {
      const w = this.knownCatWeights[i];
      if (w > 0 && Math.abs(delta - w) / w <= tolFrac) return true;
    }
    return false;
  }

  private confirmPresence(rel: number): boolean {
    return this.nearKnownCatWeight(rel) || rel > this.entryThreshold();
  }

  private endSession(): StateResult {
    this.sessionActive = false;
    this.transitionTo(this.states.ENDED);
    return this.getSessionSummary();
  }

  reset(): void {
    this.currentState = this.states.EMPTY;
    this.sessionActive = false;
    this.window = new Ring(this.windowSize);
    this.weightHistory = new Ring(this.windowSize);
    this.meanHistory = new Ring(3);
    this.previousReadings = [];
    this.preEntryWindow = new Ring(this.windowSize);
    this.preEntryStillCnt = 0;
    this.preEntryG = 0;
    this.catSeen = false;
    this.catWeight = 0;
    this.elimSum = 0;
    this.elimCount = 0;
    this.bestElimWeight = 0;
    this.bestElimDur = 0;
    this.catPresence = new Array(this.knownCatWeights.length).fill(0);
    this.exitBelowCnt = 0;
    this.gapCnt = 0;
    this.stableCnt = 0;
    this.transitions = [];
    this.wasteG = null;
  }
}

/** The median of a sorted, non-empty list. */
export function sortedMedian(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function rmsAroundMean(samples: number[]): number {
  if (samples.length < 2) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i];
  const mean = sum / samples.length;
  let sq = 0;
  for (let i = 0; i < samples.length; i++) {
    const d = samples[i] - mean;
    sq += d * d;
  }
  return Math.sqrt(sq / samples.length);
}

/**
 * Robust per-second motion metric for an eliminating period.
 *
 * Splits the (already edge-trimmed) segment into hz-sized windows (~1s),
 * computes RMS-around-mean per full window, then returns the median.
 * This keeps a brief jolt from inflating the whole-segment RMS past the
 * urination/defecation threshold.
 *
 * Fallbacks:
 * - Fewer than 2 samples: undefined (period not usable).
 * - Fewer than 1 full window: single RMS over the available samples.
 */
export function eliminatingPeriodMotionMetric(
  samples: number[],
  hz: number,
): number | undefined {
  if (samples.length < 2) return undefined;
  const windowSize = Math.max(1, Math.round(hz));
  if (samples.length < windowSize) return rmsAroundMean(samples);

  const rmsValues: number[] = [];
  const windowCount = Math.floor(samples.length / windowSize);
  for (let w = 0; w < windowCount; w++) {
    const start = w * windowSize;
    rmsValues.push(rmsAroundMean(samples.slice(start, start + windowSize)));
  }

  return sortedMedian(rmsValues.sort((a, b) => a - b));
}

/**
 * What one still period looks like by its wobble. Undefined for a period that
 * is not still, has no variance, or moves `maxMovementG` or more: that is no cat
 * holding still.
 */
export function periodEliminationType(
  period: StatePeriod,
  urinationVarianceThresholdG: number = URINATION_VARIANCE_THRESHOLD_G,
  maxMovementG: number | null = null,
): 'urination' | 'defecation' | undefined {
  const { state, variance } = period;
  if (state !== 'eliminating' || variance === undefined) return undefined;
  if (maxMovementG !== null && variance >= maxMovementG) return undefined;
  return variance < urinationVarianceThresholdG ? 'urination' : 'defecation';
}

/**
 * The visit's type by the wobble of its still periods. Periods that all read the
 * same are one elimination, split when the cat shifted position.
 */
export function determineEliminationType(
  periods: StatePeriod[],
  urinationVarianceThresholdG: number = URINATION_VARIANCE_THRESHOLD_G,
  maxMovementG: number | null = null,
): LitterboxUseEliminationType {
  const types = periods
    .map((p) =>
      periodEliminationType(p, urinationVarianceThresholdG, maxMovementG),
    )
    .filter((type) => type !== undefined);
  if (types.length === 0) return 'no_elimination';
  if (types.every((type) => type === types[0])) return types[0];
  return types.length === 2 ? 'both' : 'unknown';
}
