import React from 'react';
import { useTranslation } from 'react-i18next';
import { addDays, differenceInDays } from 'date-fns';
import type { WeightStatusDTO } from 'shared';
import {
  usePetWeightTrends,
  useWeightStatuses,
} from '@/hooks/queries/petQueries';
import {
  useRegionalPreferences,
  useFormatters,
} from '@/hooks/context/useRegionalPreferences';
import { formatCalendarDate, parseCalendarDate } from '@/lib/utils';
import { dailyMedians, toShownGrams } from '../weightGoalModel';
import { useWeightWording } from './useWeightWording';
import WeightGoalStatus, {
  type WeightGoalStatusProps,
} from './WeightGoalStatus';
import WeightTrendCardView, {
  type WeightTrendCardState,
} from './WeightTrendCardView';

interface WeightTrendCardProps {
  petId: number;
  isPending?: boolean;
}

const WEIGHT_PLACEHOLDER = '-.-- kg';

const WeightTrendCard: React.FC<WeightTrendCardProps> = ({
  petId,
  isPending = false,
}) => {
  const { t } = useTranslation();
  const { timezone } = useRegionalPreferences();
  const { formatDayMonth, formatNumber } = useFormatters();
  const { formatWeight, formatDay, timeReading, trendReading, goalReading } =
    useWeightWording();
  const {
    data: weightData,
    isLoading: isQueryLoading,
    error,
  } = usePetWeightTrends(petId, 15);
  const { data: statuses, isLoading: isStatusLoading } = useWeightStatuses();
  const status = statuses?.find((candidate) => candidate.pet_id === petId);
  const isLoading = isQueryLoading || isStatusLoading || isPending;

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

    const days = dailyMedians(points);
    const headerWeight = !weightData.todayTracked ? null : shown.weight_g;
    const headerWeightLabel =
      headerWeight == null ? null : formatWeight(headerWeight);

    const weighInsToday = points.filter(
      (point) => point.date === todayKey,
    ).length;
    const startLabel = formatDayMonth(new Date(days[0].timestamp));
    const endLabel = formatDayMonth(new Date(rangeEnd));

    state = {
      status: 'data',
      days,
      rangeEnd,
      // Day-resolution litterbox-outage/pet-away gaps — the same whole-day
      // buckets that drive `todayTracked`, so a stale day renders as one hatch
      // block instead of fragmented hour-by-hour blips.
      untrackedIntervals: weightData.untrackedDayIntervals,
      trend: trendReading(weightData, status),
      startLabel: startLabel === endLabel ? null : startLabel,
      endLabel,
      headerWeightLabel,
      timeLabel: timeReading(shown, weighInsToday),
    };
  }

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

  const goalStatus = (
    weight: WeightStatusDTO,
    hasReading: boolean,
  ): WeightGoalStatusProps =>
    weight.alert
      ? {
          alert: {
            title: t('weight_goal.alert_title'),
            loss: t('weight_goal.alert_loss', {
              grams: formatNumber(toShownGrams(weight.alert.loss_g)),
              percent: formatNumber(weight.alert.loss_percent),
              date: formatDay(weight.alert.since),
            }),
            action: t('weight_goal.alert_call_vet'),
          },
          label: '',
          bar: null,
        }
      : { alert: null, ...goalReading(weight, hasReading) };

  const shownWeight = state.status === 'data' ? state.headerWeightLabel : null;
  const goal =
    status && !isLoading
      ? {
          ...goalStatus(status, shownWeight !== null),
          note: slowLossNote(status),
        }
      : null;

  return (
    <WeightTrendCardView
      state={state}
      emptyLabel={t('overview.no_weight_data')}
      placeholder={WEIGHT_PLACEHOLDER}
      goal={goal && <WeightGoalStatus {...goal} />}
      labels={{
        title: t('weight_page.title'),
        details: t('overview.details'),
        openDetails: t('weight_page.open_details'),
      }}
    />
  );
};

function middleOf(from: Date, to: Date): Date {
  return addDays(from, Math.floor(differenceInDays(to, from) / 2));
}

export default WeightTrendCard;
