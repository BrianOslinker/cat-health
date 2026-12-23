import type { BoxCheckIn } from 'shared';

/** The four sensors under the box, a bit each in `missing_cells_mask`. */
const SENSORS = [1, 2, 3, 4];
/** Fewer weighings than this since the last look say too little either way. */
const MIN_CHECKS = 20;
/** A stray miss is normal; this many since the last look is a loose wire. */
const MIN_MISSED = 10;

export interface ScaleFault {
  /** The sensors that did not answer; empty when the total made no sense. */
  sensors: number[];
}

interface Totals {
  checks: number;
  timeouts: number;
}

const FROM_ZERO: Totals = { checks: 0, timeouts: 0 };

/**
 * Whether a sleeping box is missing scale readings. The box goes on naming the
 * sensors of its last miss after they recover, so only its count of misses
 * tells, by growing from one check-in to a later one.
 */
export class ScaleFaultWatch {
  private last: Totals | null = null;
  private current: ScaleFault | null = null;

  fault(): ScaleFault | null {
    return this.current;
  }

  hear({
    checks,
    timeouts,
    missing_cells_mask: mask,
  }: Pick<BoxCheckIn, 'checks' | 'timeouts' | 'missing_cells_mask'>): void {
    if (checks == null || timeouts == null) return;
    const totals = { checks, timeouts };
    if (!this.last) {
      this.last = totals;
      return;
    }
    const restarted =
      checks < this.last.checks || timeouts < this.last.timeouts;
    const since = restarted ? FROM_ZERO : this.last;
    if (checks - since.checks < MIN_CHECKS) {
      this.last = since;
      return;
    }
    this.current =
      timeouts - since.timeouts >= MIN_MISSED
        ? { sensors: sensorsIn(mask ?? 0) }
        : null;
    this.last = totals;
  }
}

const sensorsIn = (mask: number): number[] =>
  SENSORS.filter((sensor) => (mask >> (sensor - 1)) & 1);
