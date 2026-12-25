import {
  createSmoothAreaPath,
  createSmoothLinePath,
  type Spot,
} from './smoothPath.ts';

export interface TimePoint {
  /** Epoch ms. */
  at: number;
  value: number;
}

export interface TimeFrame {
  from: number;
  to: number;
  min: number;
  max: number;
  width: number;
  height: number;
}

/**
 * Points placed by their time, in runs that end where two are more than
 * `gapMs` apart, so missing readings are not drawn as if they were known.
 */
function runsOf(
  points: readonly TimePoint[],
  { from, to, min, max, width, height }: TimeFrame,
  gapMs: number,
): Spot[][] {
  const span = to - from || 1;
  const range = max - min || 1;
  const runs: Spot[][] = [];
  points.forEach(({ at, value }, i) => {
    const held = Math.min(Math.max(value, min), max);
    const spot = {
      x: ((at - from) / span) * width,
      y: height - ((held - min) / range) * height,
    };
    const run = runs.at(-1);
    if (run && at - points[i - 1].at <= gapMs) run.push(spot);
    else runs.push([spot]);
  });
  return runs;
}

/**
 * A curve through points in time, as an SVG `d` attribute. A point on its own
 * is a line of no length, which a round cap draws as a dot.
 */
export function createTimePath(
  points: readonly TimePoint[],
  frame: TimeFrame,
  gapMs: number,
): string {
  return runsOf(points, frame, gapMs)
    .map((run) =>
      run.length === 1
        ? `M ${run[0].x} ${run[0].y} L ${run[0].x} ${run[0].y}`
        : createSmoothLinePath(run),
    )
    .join(' ');
}

/** What lies under that curve, as an SVG `d` attribute. */
export function createTimeArea(
  points: readonly TimePoint[],
  frame: TimeFrame,
  gapMs: number,
): string {
  return runsOf(points, frame, gapMs)
    .map((run) => createSmoothAreaPath(run, frame.height))
    .filter(Boolean)
    .join(' ');
}
