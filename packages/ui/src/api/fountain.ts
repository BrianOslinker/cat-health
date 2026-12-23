import type { FountainSummaryResponseDTO } from 'shared';

import apiClient from './apiClient';

/** The shared fountain's total for yesterday beside its usual day. */
export async function getFountainSummary(timezone: string) {
  const { data } = await apiClient.get<FountainSummaryResponseDTO>(
    '/fountain',
    { params: { timezone } },
  );
  return data;
}
