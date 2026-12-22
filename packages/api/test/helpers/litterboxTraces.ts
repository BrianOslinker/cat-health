const HZ = 10;
const SETTLED_S = 5;
const MOVING_S = 10;
const MOVEMENT_G = 60;

function samples(seconds: number, gramsAt: (i: number) => number): number[] {
  return Array.from({ length: Math.round(seconds * HZ) }, (_, i) => gramsAt(i));
}

/** A cat of `standingG` (box included) shifting about, never still. */
export function movingCat(seconds: number, standingG: number): number[] {
  return samples(seconds, (i) => standingG + MOVEMENT_G * Math.sin(1.3 * i));
}

/** Where the still stretch of a `visitTrace` begins. */
export const STILL_START = (SETTLED_S + MOVING_S) * HZ;

/**
 * Grams at 10 Hz for one visit: the box at rest, a cat moving, holding still
 * with a wobble of `wobbleG` RMS, moving again, then what it left behind.
 */
export function visitTrace(opts: {
  catG: number;
  stillS: number;
  wobbleG: number;
  wasteG: number;
  baseG?: number;
}): number[] {
  const { catG, stillS, wobbleG, wasteG, baseG = 0 } = opts;
  const standingG = baseG + catG;
  return [
    ...samples(SETTLED_S, () => baseG),
    ...movingCat(MOVING_S, standingG),
    ...samples(
      stillS,
      (i) => standingG + wobbleG * Math.SQRT2 * Math.sin(1.3 * i),
    ),
    ...movingCat(MOVING_S, standingG),
    ...samples(SETTLED_S, (i) => baseG + wasteG + 0.3 * Math.sin(i)),
  ];
}
