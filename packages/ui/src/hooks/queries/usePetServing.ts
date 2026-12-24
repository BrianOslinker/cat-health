import { petServing, type PetServing } from '@/lib/petServing';

import { useFoods } from './foodQueries';
import { usePetDietaryNeeds, useWeightStatuses } from './petQueries';

/** How much to feed a pet a day, null until known, and whether a fast weight loss warning is up. */
export function usePetServing(petId: number): {
  serving: PetServing | null;
  isLosingFast: boolean;
} {
  const { data: needs } = usePetDietaryNeeds(petId);
  const { data: foods } = useFoods();
  const { data: statuses } = useWeightStatuses();
  const status = statuses?.find((one) => one.pet_id === petId);

  return {
    serving: needs && foods ? petServing(needs, foods) : null,
    isLosingFast: status?.alert != null,
  };
}
