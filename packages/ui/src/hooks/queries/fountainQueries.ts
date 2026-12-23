import { useQuery } from '@tanstack/react-query';

import { getFountainSummary } from '@/api/fountain';
import { useRegionalPreferences } from '@/hooks/context/useRegionalPreferences';

export function useFountainSummary() {
  const { timezone } = useRegionalPreferences();
  return useQuery({
    queryKey: ['fountainSummary', timezone],
    queryFn: () => getFountainSummary(timezone),
  });
}
