import { petServing, type PetServing } from '@/lib/petServing';

import { useFoods } from './foodQueries';
import { usePetDietaryNeeds, useWeightStatuses } from './petQueries';

/** Whether a pet is losing weight too fast, as far as it can be told. */
export type FastLossCheck = 'checking' | 'unknown' | 'losing_fast' | 'clear';

/** How much to feed a pet a day, null until known, and whether cutting her food is safe to suggest. */
export function usePetServing(petId: number): {
  serving: PetServing | null;
  fastLoss: FastLossCheck;
} {
  const { data: needs } = usePetDietaryNeeds(petId);
  const { data: foods } = useFoods();
  const { data: statuses, isPending, isError } = useWeightStatuses();

  const fastLoss = (): FastLossCheck => {
    if (isPending) return 'checking';
    /* A failed refetch keeps the old answer, which may have missed a loss. */
    if (isError) return 'unknown';
    const status = statuses?.find((one) => one.pet_id === petId);
    if (!status) return 'unknown';
    return status.alert ? 'losing_fast' : 'clear';
  };

  return {
    serving: needs && foods ? petServing(needs, foods) : null,
    fastLoss: fastLoss(),
  };
}
