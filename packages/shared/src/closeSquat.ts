import type { LitterboxPetRules } from './schemas/api/litterboxRules.ts';

type Period = { state: string; start: number; end: number };

/**
 * How far from the longest pee a squat's length says too little, either way:
 * 7.5 to 12.5 s at 10 s. Chosen on one cat's visits.
 */
export const CLOSE_CALL_S = 2.5;

/**
 * Cats spend longer in the box before a poop. Fitted to one cat: 14 of 16
 * confirmed pees came sooner than this, and all ten poops later.
 */
export const LONG_BEFORE_S = 27;

const tenths = (value: number) => Math.round(value * 10) / 10;

type DurationRules = Pick<
  LitterboxPetRules,
  'longest_pee_s' | 'with_time_before' | 'close_call_s' | 'long_before_s'
>;

/**
 * The squats, in seconds and both ends included, whose length says too little,
 * and the time in the box before one that speaks for a poop. A cat's own values
 * count only with `with_time_before`.
 */
export function closeSquatLimits(rules: DurationRules) {
  const own = rules.with_time_before ? rules : undefined;
  const closeS = own?.close_call_s ?? CLOSE_CALL_S;
  return {
    from: tenths(Math.max(0, rules.longest_pee_s - closeS)),
    to: tenths(rules.longest_pee_s + closeS),
    longBeforeS: own?.long_before_s ?? LONG_BEFORE_S,
  };
}

/**
 * The longest squat of a visit, to a tenth of a second, and the seconds the
 * cat was in the box before it. Null when it never held still.
 */
export function longestSquat(periods: readonly Period[], hz: number) {
  const squats = periods.filter(({ state }) => state === 'eliminating');
  if (squats.length === 0) return null;
  const longest = squats.reduce((best, squat) =>
    squat.end - squat.start > best.end - best.start ? squat : best,
  );
  const gotIn = Math.min(
    ...periods
      .filter(({ state }) => state === 'occupied' || state === 'eliminating')
      .map(({ start }) => start),
  );
  return {
    stillS: tenths((longest.end - longest.start) / hz),
    beforeS: (longest.start - gotIn) / hz,
  };
}

export function isCloseSquat(
  stillS: number,
  { from, to }: { from: number; to: number },
): boolean {
  return stillS >= from && stillS <= to;
}
