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
import type { TranslationKey } from '@/lib/translationKey';
import { formatCalendarDate, parseCalendarDate } from '@/lib/utils';
import {
  dailyMedians,
  toShownGrams,
  weightTrend,
  type WeightTrend,
} from '../weightGoalModel';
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

const TREND_KEYS = {
  gaining: 'weight_goal.gaining',
  stable: 'weight_goal.stable',
  losing: 'weight_goal.losing',
} as const satisfies Record<WeightTrend, TranslationKey>;

/** Spoken, where the dates under the chart are not at hand. */
const SPOKEN_TREND_KEYS = {
  gaining: 'weight_goal.trend_gaining',
  stable: 'weight_goal.trend_stable',
  losing: 'weight_goal.trend_losing',
} as const satisfies Record<WeightTrend, TranslationKey>;

const WEIGHT_PLACEHOLDER = '-.-- kg';

const WeightTrendCard: React.FC<WeightTrendCardProps> = ({
  petId,
  isPending = false,
}) => {
  const { t } = useTranslation();
  const { timezone } = useRegionalPreferences();
  const { formatDayMonth, formatNumber, formatTime } = useFormatters();
  const { formatWeight, formatDay, goalReading } = useWeightWording();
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
    const trend = weightTrend(days);

    const headerWeight = !weightData.todayTracked ? null : shown.weight_g;
    const headerWeightLabel =
      headerWeight == null ? null : formatWeight(headerWeight);

    const weighInsToday = points.filter(
      (point) => point.date === todayKey,
    ).length;
    const shownTime = () => {
      if (shown.date !== todayKey) {
        return formatDay(shown.date);
      }
      /* The middle of several was not weighed at any one time. */
      return weighInsToday > 1
        ? t('weight_goal.today')
        : t('weight_goal.today_at', {
            time: formatTime(new Date(shown.timestamp)),
          });
    };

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
      /* Two weeks can look flat, or up, beside a loss worth a word. */
      trend:
        trend === null ||
        headerWeight === null ||
        status?.slow_loss ||
        status?.alert
          ? null
          : {
              direction: trend.direction,
              label: t(TREND_KEYS[trend.direction]),
              spoken: t(SPOKEN_TREND_KEYS[trend.direction], {
                date: startLabel,
              }),
            },
      startLabel: startLabel === endLabel ? null : startLabel,
      endLabel,
      spokenChart: t('weight_page.spoken', {
        from: startLabel,
        to: endLabel,
        first: formatWeight(days[0].grams),
        last: formatWeight(days[days.length - 1].grams),
      }),
      headerWeightLabel,
      timeLabel: shownTime(),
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
