/**
 * What a cat straining to pee leaves on the scale: a long squat and little or
 * nothing in the litter. One can be a small poop or a rest, so it takes two.
 * The limits are from one cat.
 */
const STRAIN = { longerThanS: 10, underG: 15, withinHours: 48 } as const;
const HOUR_MS = 3_600_000;

interface Visit {
  timestamp: string;
  still_s?: number;
  elimination_weight?: number;
}

const mayBeStrain = ({ still_s, elimination_weight }: Visit) =>
  still_s !== undefined &&
  still_s > STRAIN.longerThanS &&
  elimination_weight !== undefined &&
  elimination_weight < STRAIN.underG;

/**
 * When each such squat came soon after another, whatever the visits were
 * called. `visits` is oldest first, and so is the answer.
 */
export function repeatedStrain(visits: readonly Visit[]): string[] {
  const squats = visits.filter(mayBeStrain).map(({ timestamp }) => timestamp);
  return squats.filter(
    (timestamp, index) =>
      index > 0 &&
      Date.parse(timestamp) - Date.parse(squats[index - 1]) <=
        STRAIN.withinHours * HOUR_MS,
  );
}
