import type { QueryClient } from '@tanstack/react-query';

/** Everything shown that a re-score of past visits can change. */
export function invalidateRescoredVisits(queryClient: QueryClient): void {
  for (const queryKey of [
    ['device'],
    ['devices'],
    ['deviceEvents'],
    ['deviceAnnotationEvents'],
    ['petEvents'],
    ['event'],
    ['litterboxTrends'],
    ['weightTrends'],
    ['weightStatus'],
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}
