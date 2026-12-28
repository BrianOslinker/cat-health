import assert from 'node:assert/strict';

import type {
  LitterSummaryResponseDTO,
  WeightStatusDTO,
  FoodTrendsResponseDTO,
} from 'shared';

export interface Scene {
  catsAreIll: boolean;
  scaleIsUnsteady: boolean;
}

/** What is wrong in each of the demo's recordings. The demo's menu names them. */
const SCENES = {
  health: { catsAreIll: true, scaleIsUnsteady: false },
  scale: { catsAreIll: false, scaleIsUnsteady: true },
  well: { catsAreIll: false, scaleIsUnsteady: false },
} satisfies Record<string, Scene>;

export function sceneNamed(name: string | undefined): Scene {
  const scene = Object.entries(SCENES).find(([key]) => key === name)?.[1];
  assert.ok(scene, `Name a scene: ${Object.keys(SCENES).join(', ')}`);
  return scene;
}

/** Stops a recording whose pages would warn of more, or of less, than its scene says. */
export function assertWarnings(
  { catsAreIll, scaleIsUnsteady }: Scene,
  cats: Record<
    'biscuit' | 'pepper',
    {
      weight: WeightStatusDTO;
      litter: LitterSummaryResponseDTO;
      food: FoodTrendsResponseDTO;
    }
  >,
): void {
  const found = ({ weight, litter, food }: (typeof cats)['biscuit']) => ({
    fastLoss: weight.alert !== null,
    slowLoss: weight.slow_loss !== null,
    pees: litter.verdict,
    hasSmallPees: litter.small_pees.length > 0,
    hasRepeatedSquats: litter.repeated_strain.length > 0,
    hasLongGap: litter.long_pee_gap !== null,
    hasPeedToday: (litter.days.at(-1)?.pees ?? 0) > 0,
    eatsAsPlanned: food.every(
      ({ amount, lowerBound, upperBound }) =>
        lowerBound != null &&
        upperBound != null &&
        amount >= lowerBound &&
        amount <= upperBound,
    ),
    hasUnassigned: litter.unassigned.length > 0,
    faultyBoxes: litter.boxes.filter(
      (box) => !box.working || box.scale_fault || box.scale_unsteady,
    ).length,
  });
  const well = {
    fastLoss: false,
    slowLoss: false,
    pees: 'usual',
    hasSmallPees: false,
    hasRepeatedSquats: false,
    hasLongGap: false,
    hasPeedToday: true,
    eatsAsPlanned: !catsAreIll,
    hasUnassigned: catsAreIll,
    faultyBoxes: scaleIsUnsteady ? 1 : 0,
  };
  assert.deepEqual(
    { biscuit: found(cats.biscuit), pepper: found(cats.pepper) },
    {
      biscuit: {
        ...well,
        fastLoss: catsAreIll,
        hasSmallPees: catsAreIll,
        hasRepeatedSquats: catsAreIll,
      },
      pepper: {
        ...well,
        slowLoss: catsAreIll,
        pees: catsAreIll ? 'more' : 'usual',
      },
    },
  );
}
