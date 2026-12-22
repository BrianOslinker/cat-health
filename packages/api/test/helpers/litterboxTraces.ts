const HZ = 10;
const SETTLED_S = 5;
const MOVING_S = 10;
const MOVEMENT_G = 60;

function samples(
  seconds: number,
  gramsAt: (i: number) => number,
  hz = HZ,
): number[] {
  return Array.from({ length: Math.round(seconds * hz) }, (_, i) => gramsAt(i));
}

/** A cat of `standingG` (box included) shifting about, never still. */
export function movingCat(
  seconds: number,
  standingG: number,
  hz = HZ,
): number[] {
  return samples(
    seconds,
    (i) => standingG + MOVEMENT_G * Math.sin(1.3 * i),
    hz,
  );
}

/** Where the still stretch of a 10 Hz `visitTrace` begins. */
export const STILL_START = (SETTLED_S + MOVING_S) * HZ;

/**
 * Grams for one visit, at 10 Hz unless `hz` says otherwise: the box at rest, a cat moving, holding still
 * with a wobble of `wobbleG` RMS, moving again, then what it left behind.
 */
export function visitTrace(opts: {
  catG: number;
  stillS: number;
  wobbleG: number;
  wasteG: number;
  movingS?: number; // each of the two movement stretches
  baseG?: number;
  hz?: number;
}): number[] {
  const { catG, stillS, wobbleG, wasteG, baseG = 0, hz = HZ } = opts;
  const { movingS = MOVING_S } = opts;
  const standingG = baseG + catG;
  return [
    ...samples(SETTLED_S, () => baseG, hz),
    ...movingCat(movingS, standingG, hz),
    ...samples(
      stillS,
      (i) => standingG + wobbleG * Math.SQRT2 * Math.sin(1.3 * i),
      hz,
    ),
    ...movingCat(movingS, standingG, hz),
    ...samples(SETTLED_S, (i) => baseG + wasteG + 0.3 * Math.sin(i), hz),
  ];
}
