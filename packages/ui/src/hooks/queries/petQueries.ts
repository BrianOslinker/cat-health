import {
  queryOptions,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  keepPreviousData,
} from '@tanstack/react-query';

import {
  deleteEvent,
  getPetEvents,
  getRecentPetEventsByType,
  getPets,
  getPetWeightTrends,
  getPetWeighIns,
  getPetWaterTrends,
  getPetFoodTrends,
  getPetLitterboxTrends,
  getLitterSummary,
  getPetDietaryNeeds,
  getWeightStatuses,
  dismissSlowWeightLoss,
  dismissWeightAlert,
  putPetDietaryNeeds,
  updateEvent,
  getPet,
  createPet,
  updatePet,
  deletePet,
  setPetPresence,
  closePetProfile,
  reopenPetProfile,
  uploadPetAvatar,
  deletePetAvatar,
  getPetLitterboxRules,
  savePetLitterboxRules,
  previewPetLitterboxRules,
  rescorePetLitterboxVisits,
} from '@/api/pets';
import type {
  PostPetRequestDTO,
  PatchPetRequestDTO,
  PatchEventRequestDTO,
  LitterboxTrendQueryDTO,
  PutPetPresenceRequestDTO,
  GetPetResponseDTO,
  PutDietaryNeedsRequest,
  LitterboxPetRules,
} from 'shared';
import { dateRangeToTimeRange, type DateRange } from '@/lib/utils';
import { invalidateRescoredVisits } from './invalidateRescoredVisits';
import { useRegionalPreferences } from '@/hooks/context/useRegionalPreferences';

export function usePets() {
  return useQuery({
    queryKey: ['pets'],
    queryFn: () => getPets(),
  });
}

export function usePet(petId: number, enabled: boolean) {
  return useQuery({
    queryKey: ['pet', petId],
    queryFn: () => getPet(petId),
    enabled,
  });
}

export function usePetEvents(
  petId: number,
  currentDateRange: DateRange,
  enabled: boolean,
) {
  const { timezone } = useRegionalPreferences();
  return useQuery({
    queryKey: ['petEvents', petId, currentDateRange, timezone],
    queryFn: () => {
      const { startTime, endTime } = dateRangeToTimeRange(
        currentDateRange,
        timezone,
      );
      return getPetEvents(petId, startTime, endTime, 5000);
    },
    enabled,
    // Keep prior day while the range changes, but never flash another pet's events.
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === petId ? previousData : undefined,
  });
}

/**
 * The window the log flow reads "recent" and "usual" out of. Wide enough that
 * a household rotating a handful of foods still shows three distinct ones,
 * short enough to stay a cheap fetch.
 */
const RECENT_FOOD_INTAKE_LIMIT = 30;

export function useRecentFoodIntakes(petId: number, enabled: boolean) {
  return useQuery({
    queryKey: ['recentFoodIntakes', petId],
    queryFn: () =>
      getRecentPetEventsByType(petId, 'food_intake', RECENT_FOOD_INTAKE_LIMIT),
    enabled,
  });
}

export function useDeleteEvent(petId: number, currentDateRange: DateRange) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (eventId: number) => deleteEvent(eventId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['petEvents', petId, currentDateRange],
      });
    },
  });
}

export function useUpdateEvent(petId: number, currentDateRange: DateRange) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      eventId,
      data,
    }: {
      eventId: number;
      data: PatchEventRequestDTO;
    }) => updateEvent(eventId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['petEvents', petId, currentDateRange],
      });
    },
  });
}

export function usePetWeightTrends(petId: number, days: number) {
  const { timezone } = useRegionalPreferences();
  return useQuery({
    queryKey: ['weightTrends', petId, days, timezone],
    queryFn: () => getPetWeightTrends(petId, { days, timezone }),
    enabled: petId > 0,
  });
}

export function usePetWeighIns(petId: number, days: number | undefined) {
  const { timezone } = useRegionalPreferences();
  return useQuery({
    /* Under `weightTrends`, so whatever refreshes those refreshes this. */
    queryKey: ['weightTrends', petId, 'weighIns', days ?? 'all', timezone],
    /* With the span and time of the answer, which the chart is drawn to. */
    queryFn: async () => ({
      weighIns: await getPetWeighIns(petId, { days, timezone }),
      days,
      fetchedAt: Date.now(),
    }),
    enabled: petId > 0,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === petId ? previous : undefined,
  });
}

/** Every pet's weight status, in one request the switcher and the weight card share. */
export function useWeightStatuses() {
  const { timezone } = useRegionalPreferences();
  return useQuery({
    queryKey: ['weightStatus', timezone],
    queryFn: () => getWeightStatuses(timezone),
  });
}

function useDismissWeightNotice(dismiss: () => Promise<void>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: dismiss,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['weightStatus'] }),
  });
}

export function useDismissWeightAlert(petId: number) {
  return useDismissWeightNotice(() => dismissWeightAlert(petId));
}

export function useDismissSlowWeightLoss(petId: number) {
  return useDismissWeightNotice(() => dismissSlowWeightLoss(petId));
}

export function usePetWaterTrends(petId: number, days: number) {
  const { timezone } = useRegionalPreferences();
  return useQuery({
    queryKey: ['waterTrends', petId, days, timezone],
    queryFn: () => getPetWaterTrends(petId, { days, timezone }),
    enabled: petId > 0,
  });
}

export function usePetFoodTrends(petId: number, days: number) {
  const { timezone } = useRegionalPreferences();
  return useQuery({
    queryKey: ['foodTrends', petId, days, timezone],
    queryFn: () => getPetFoodTrends(petId, { days, timezone }),
    enabled: petId > 0,
  });
}

export function usePetLitterboxTrends(
  petId: number,
  query: Omit<LitterboxTrendQueryDTO, 'timezone'>,
  enabled = true,
) {
  const { timezone } = useRegionalPreferences();
  const requestQuery = { ...query, timezone };
  return useQuery({
    queryKey: ['litterboxTrends', petId, requestQuery],
    queryFn: () => getPetLitterboxTrends(petId, requestQuery),
    enabled,
    placeholderData: keepPreviousData,
  });
}

const LITTER_SUMMARY_REFRESH_MS = 5 * 60_000;

/** Keyed under `litterboxTrends`, so whatever refreshes the visits refreshes this. */
const litterSummaryQuery = (petId: number, timezone: string) =>
  queryOptions({
    queryKey: ['litterboxTrends', petId, 'summary', timezone],
    queryFn: () => getLitterSummary(petId, timezone),
    enabled: petId > 0,
    refetchInterval: LITTER_SUMMARY_REFRESH_MS,
  });

export function useLitterSummary(petId: number) {
  const { timezone } = useRegionalPreferences();
  return useQuery(litterSummaryQuery(petId, timezone));
}

/** Each pet's summary in the order asked for, undefined until it is known. */
export function useLitterSummaries(petIds: readonly number[]) {
  const { timezone } = useRegionalPreferences();
  return useQueries({
    queries: petIds.map((petId) => litterSummaryQuery(petId, timezone)),
  }).map(({ data }) => data);
}

export function useCreatePet() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PostPetRequestDTO) => createPet(data),
    onSuccess: (newPet) => {
      // Invalidate and update cache optimistically
      queryClient.invalidateQueries({ queryKey: ['pets'] });
      queryClient.setQueryData(['pet', newPet.id], newPet);
    },
  });
}

export function useUpdatePet(petId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PatchPetRequestDTO) => updatePet(petId, data),
    onSuccess: (updatedPet) => {
      queryClient.invalidateQueries({ queryKey: ['pets'] });
      queryClient.setQueryData(['pet', petId], updatedPet);
    },
  });
}

export function useUploadPetAvatar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ petId, file }: { petId: number; file: File }) =>
      uploadPetAvatar(petId, file),
    onSuccess: (_result, { petId }) => {
      queryClient.invalidateQueries({ queryKey: ['pets'] });
      queryClient.invalidateQueries({ queryKey: ['pet', petId] });
    },
  });
}

export function useDeletePetAvatar(petId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deletePetAvatar(petId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pets'] });
      queryClient.invalidateQueries({ queryKey: ['pet', petId] });
    },
  });
}

export function useDeletePet(petId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deletePet(petId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pets'] });
      queryClient.removeQueries({ queryKey: ['pet', petId] });
    },
  });
}

const TREND_KEYS = [
  'weightTrends',
  'waterTrends',
  'foodTrends',
  'litterboxTrends',
];

/** A presence change opens or closes an untracked interval in that pet's trends. */
function invalidatePetHistory(
  queryClient: ReturnType<typeof useQueryClient>,
  petId: number,
) {
  queryClient.invalidateQueries({ queryKey: ['pets'] });
  queryClient.invalidateQueries({ queryKey: ['pet', petId] });
  queryClient.invalidateQueries({ queryKey: ['petEvents', petId] });
  for (const trendKey of TREND_KEYS) {
    queryClient.invalidateQueries({ queryKey: [trendKey, petId] });
  }
  queryClient.invalidateQueries({ queryKey: ['weightStatus'] });
}

export function useSetPetPresence(petId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: PutPetPresenceRequestDTO) =>
      setPetPresence(petId, input),
    onSuccess: () => invalidatePetHistory(queryClient, petId),
  });
}

/**
 * Closing or reopening also adds or removes the pet's events from every shared
 * timeline, so those lists refetch along with the pet's own history.
 */
function useProfileLifecycle(
  petId: number,
  action: (id: number) => Promise<GetPetResponseDTO>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => action(petId),
    onSuccess: (pet) => {
      queryClient.setQueryData(['pet', petId], pet);
      invalidatePetHistory(queryClient, petId);
      for (const listKey of [
        'events',
        'deviceEvents',
        'deviceAnnotationEvents',
      ]) {
        queryClient.invalidateQueries({ queryKey: [listKey] });
      }
    },
  });
}

export function useCloseProfile(petId: number) {
  return useProfileLifecycle(petId, closePetProfile);
}

export function useReopenProfile(petId: number) {
  return useProfileLifecycle(petId, reopenPetProfile);
}

/** A pet's dietary needs, read in the user's timezone so "today" matches the rest of the app. */
export function usePetDietaryNeeds(petId: number) {
  const { timezone } = useRegionalPreferences();
  return useQuery({
    queryKey: ['dietaryNeeds', petId, timezone],
    queryFn: () => getPetDietaryNeeds(petId, timezone),
    enabled: petId > 0,
  });
}

/** Saves a pet's dietary needs; the trends are judged against the bands, so they refetch too. */
export function useSavePetDietaryNeeds(petId: number) {
  const queryClient = useQueryClient();
  const { timezone } = useRegionalPreferences();
  return useMutation({
    mutationFn: (change: PutDietaryNeedsRequest) =>
      putPetDietaryNeeds(petId, change, timezone),
    onSuccess: (needs) => {
      queryClient.setQueryData(['dietaryNeeds', petId, timezone], needs);
      queryClient.invalidateQueries({ queryKey: ['foodTrends', petId] });
      queryClient.invalidateQueries({ queryKey: ['waterTrends', petId] });
      queryClient.invalidateQueries({ queryKey: ['weightStatus'] });
    },
  });
}

export function usePetLitterboxRules(petId: number) {
  return useQuery({
    queryKey: ['petLitterboxRules', petId],
    queryFn: () => getPetLitterboxRules(petId),
  });
}

export function useSavePetLitterboxRules(petId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (rules: LitterboxPetRules) =>
      savePetLitterboxRules(petId, rules),
    onSuccess: (saved) => {
      queryClient.setQueryData(['petLitterboxRules', petId], saved);
      void queryClient.invalidateQueries({ queryKey: ['litterboxRules'] });
    },
  });
}

export function usePreviewPetLitterboxRules(petId: number) {
  return useMutation({
    mutationFn: (rules: LitterboxPetRules) =>
      previewPetLitterboxRules(petId, rules),
  });
}

/** Re-scores the pet's past visits, in every box, by its saved rules. */
export function useRescorePetLitterboxVisits(petId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => rescorePetLitterboxVisits(petId),
    onSettled: () => invalidateRescoredVisits(queryClient),
  });
}
