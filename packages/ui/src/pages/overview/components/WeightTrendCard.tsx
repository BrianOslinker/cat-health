import React from 'react';
import { useTranslation } from 'react-i18next';
import { addDays, differenceInDays, formatRelative } from 'date-fns';
import type { WeightStatusDTO } from 'shared';
import {
  usePetWeightTrends,
  useWeightStatuses,
} from '@/hooks/queries/petQueries';
import { usePetContext } from '@/hooks/context/usePetContext';
import {
  useRegionalPreferences,
  useFormatters,
} from '@/hooks/context/useRegionalPreferences';
import { formatCalendarDate, parseCalendarDate } from '@/lib/utils';
import { barPosition, goalDistance, toShownGrams } from '../weightGoalModel';
import type { TranslationKey } from '@/lib/translationKey';
import WeightGoalSheet from './WeightGoalSheet';
import WeightGoalStatus, {
  type WeightGoalStatusProps,
} from './WeightGoalStatus';
import WeightTrendCardView, {
  type WeightTrendCardState,
  type WeightTrend,
} from './WeightTrendCardView';

interface WeightTrendCardProps {
  petId: number;
  isPending?: boolean;
}

const WEIGHT_PLACEHOLDER = '-.-- kg';

const DISTANCE_KEYS = {
  above: 'weight_goal.above_goal',
  below: 'weight_goal.below_goal',
  well_below: 'weight_goal.well_below_goal',
} as const satisfies Record<string, TranslationKey>;

const WeightTrendCard: React.FC<WeightTrendCardProps> = ({
  petId,
  isPending = false,
}) => {
  const { t } = useTranslation();
  const { timezone } = useRegionalPreferences();
  const { formatDate, formatDayMonth, formatNumber } = useFormatters();
  const {
    data: weightData,
    isLoading: isQueryLoading,
    error,
  } = usePetWeightTrends(petId, 15);
  const { selectedPet } = usePetContext();
  const { data: statuses, isLoading: isStatusLoading } = useWeightStatuses();
  const status = statuses?.find((candidate) => candidate.pet_id === petId);
  const [isGoalOpen, setGoalOpen] = React.useState(false);
  const isLoading = isQueryLoading || isStatusLoading || isPending;

  const formatWeight = (grams: number) =>
    t('weight_goal.kilograms', {
      weight: formatNumber(grams / 1000, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    });

  let state: WeightTrendCardState;
  if (!isLoading && (error || !weightData || weightData.points.length === 0)) {
    state = { status: 'empty' };
  } else if (isLoading || !weightData) {
    state = { status: 'loading' };
  } else {
    const points = weightData.points;
    const rangeEnd = new Date(weightData.rangeEnd).getTime();
    const todayKey = formatCalendarDate(new Date(), timezone);
    const latestPoint = points[points.length - 1];
    const shown = status?.latest ?? {
      date: latestPoint.date,
      weight_g: latestPoint.weight,
      timestamp: latestPoint.timestamp,
    };

    const oldestWeight = points[0]?.weight ?? 0;
    const latestWeight = latestPoint?.weight ?? 0;
    const weightChange = latestWeight - oldestWeight;
    const weightChangePercent =
      oldestWeight > 0 ? (weightChange / oldestWeight) * 100 : 0;

    const trend: WeightTrend =
      Math.abs(weightChangePercent) < 1
        ? 'stable'
        : weightChangePercent > 0
          ? 'gaining'
          : 'losing';

    const headerWeight = !weightData.todayTracked ? null : shown.weight_g;
    const headerWeightLabel =
      headerWeight == null ? null : formatWeight(headerWeight);

    const timeLabel =
      shown.date === todayKey
        ? formatRelative(new Date(shown.timestamp), new Date())
        : formatDate(new Date(shown.timestamp), 'short');

    state = {
      status: 'data',
      points,
      rangeEnd,
      // Day-resolution litterbox-outage/pet-away gaps — the same whole-day
      // buckets that drive `todayTracked`, so a stale day renders as one hatch
      // block instead of fragmented hour-by-hour blips.
      untrackedIntervals: weightData.untrackedDayIntervals,
      /* Two weeks can look flat, or up, beside a loss worth a word. */
      trend: status?.slow_loss || status?.alert ? null : trend,
      headerWeightLabel,
      timeLabel,
    };
  }

  const formatDay = (date: string) =>
    formatDayMonth(parseCalendarDate(date, timezone));

  const slowLossNote = ({
    slow_loss,
  }: WeightStatusDTO): WeightGoalStatusProps['note'] =>
    slow_loss && {
      title: t('weight_goal.slow_title'),
      text: t('weight_goal.slow_loss_brief', {
        grams: formatNumber(toShownGrams(slow_loss.loss_g)),
        percent: formatNumber(slow_loss.loss_percent),
        date: formatDayMonth(
          middleOf(
            parseCalendarDate(slow_loss.before_from, timezone),
            parseCalendarDate(slow_loss.before_to, timezone),
          ),
        ),
      }),
    };

  /** `hasReading` is whether the card shows a weight for the bar to stand for. */
  const goalStatus = (
    { latest, goal_g, at_goal, alert }: WeightStatusDTO,
    hasReading: boolean,
  ): WeightGoalStatusProps => {
    if (alert) {
      return {
        alert: {
          title: t('weight_goal.alert_title'),
          loss: t('weight_goal.alert_loss', {
            grams: formatNumber(toShownGrams(alert.loss_g)),
            percent: formatNumber(alert.loss_percent),
            date: formatDay(alert.since),
          }),
          action: t('weight_goal.alert_call_vet'),
        },
        label: '',
        bar: null,
      };
    }
    if (goal_g === null) {
      return {
        alert: null,
        label: t('weight_goal.set_goal'),
        muted: true,
        bar: null,
      };
    }
    if (!latest || !hasReading) {
      return {
        alert: null,
        label: latest
          ? t('weight_goal.last_weighed', { date: formatDay(latest.date) })
          : t('overview.no_weight_data'),
        muted: true,
        bar: null,
      };
    }
    const distance = goalDistance(latest.weight_g, goal_g, at_goal);
    return {
      alert: null,
      label:
        distance.kind === 'at_goal'
          ? t('weight_goal.at_goal')
          : t(DISTANCE_KEYS[distance.kind], {
              grams: formatNumber(distance.grams),
            }),
      bar: {
        position: barPosition(latest.weight_g, goal_g),
        goalLabel: formatWeight(goal_g),
      },
    };
  };

  const shownWeight = state.status === 'data' ? state.headerWeightLabel : null;
  const goal =
    status && !isLoading
      ? {
          ...goalStatus(status, shownWeight !== null),
          note: slowLossNote(status),
        }
      : null;
  const spokenStatus = [
    shownWeight,
    goal?.alert
      ? `${goal.alert.title}. ${goal.alert.loss} ${goal.alert.action}`
      : goal?.label,
    goal?.bar?.goalLabel,
    goal?.note && `${goal.note.title}. ${goal.note.text}`,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <>
      <WeightTrendCardView
        state={state}
        emptyLabel={t('overview.no_weight_data')}
        placeholder={WEIGHT_PLACEHOLDER}
        goal={goal && <WeightGoalStatus {...goal} />}
        ariaLabel={t('weight_goal.card_label', {
          pet: selectedPet?.name ?? '',
          status: spokenStatus,
        })}
        onOpen={status ? () => setGoalOpen(true) : undefined}
      />
      {status && (
        <WeightGoalSheet
          key={petId}
          open={isGoalOpen}
          onClose={() => setGoalOpen(false)}
          status={status}
        />
      )}
    </>
  );
};

function middleOf(from: Date, to: Date): Date {
  return addDays(from, Math.floor(differenceInDays(to, from) / 2));
}

export default WeightTrendCard;
