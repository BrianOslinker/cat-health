import { useTranslation } from 'react-i18next';
import type { WeightStatusDTO, WeightTrendsResponseDTO } from 'shared';

import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import type { TranslationKey } from '@/lib/translationKey';
import { formatCalendarDate, parseCalendarDate } from '@/lib/utils';
import {
  barPosition,
  dailyMedians,
  goalDistance,
  isFastLoss,
  trendTone,
  weightTrend,
  type WeightTrend,
} from '../weightGoalModel';
import type { WeightGoalStatusProps } from './WeightGoalStatus';
import type { WeightTrendReading } from './WeightReading';

const TREND_KEYS = {
  gaining: 'weight_goal.gaining',
  stable: 'weight_goal.stable',
  losing: 'weight_goal.losing',
} as const satisfies Record<WeightTrend, TranslationKey>;

const SPOKEN_TREND_KEYS = {
  gaining: 'weight_goal.trend_gaining',
  stable: 'weight_goal.trend_stable',
  losing: 'weight_goal.trend_losing',
} as const satisfies Record<WeightTrend, TranslationKey>;

/** How the Overview card and the weight page say a weight and its goal. */
export function useWeightWording() {
  const { t } = useTranslation();
  const { formatDate, formatDayMonth, formatNumber, formatTime, timezone } =
    useFormatters();

  const formatWeight = (grams: number) =>
    t('weight_goal.kilograms', {
      weight: formatNumber(grams / 1000, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    });

  /** A `yyyy-MM-dd` date as a day and month, with the year when it is not this one. */
  const formatDay = (date: string) => {
    const thisYear = formatCalendarDate(new Date(), timezone).slice(0, 4);
    const day = parseCalendarDate(date, timezone);
    return date.startsWith(thisYear) ? formatDayMonth(day) : formatDate(day);
  };

  /** When a weight was taken; `count` is the weigh-ins of that day. */
  const timeReading = (
    { date, timestamp }: { date: string; timestamp: string },
    count: number,
  ) => {
    if (date !== formatCalendarDate(new Date(), timezone)) {
      return formatDay(date);
    }
    /* The middle of several was not weighed at any one time. */
    return count > 1 ? t('weight_goal.today') : formatTime(new Date(timestamp));
  };

  /** Which way two weeks of weigh-ins went; null when there is nothing to say. */
  const trendReading = (
    { points, todayTracked }: WeightTrendsResponseDTO,
    status: WeightStatusDTO | undefined,
  ): WeightTrendReading | null => {
    const days = dailyMedians(points);
    const trend = weightTrend(days);
    /* Two weeks can look flat, or up, beside a loss worth a word. */
    if (!trend || !todayTracked || status?.slow_loss || status?.alert) {
      return null;
    }
    const distance =
      status?.goal_g != null && status.latest
        ? goalDistance(status.latest.weight_g, status.goal_g, status.at_goal)
        : null;
    return {
      direction: trend.direction,
      tone: trendTone(
        trend.direction,
        distance,
        isFastLoss(-trend.changePercent, trend.spanDays),
      ),
      label: t(TREND_KEYS[trend.direction]),
      spoken: t(SPOKEN_TREND_KEYS[trend.direction], {
        date: formatDayMonth(new Date(days[0].timestamp)),
      }),
    };
  };

  /** `hasReading` is whether a weight is shown for the bar to stand for. */
  const goalReading = (
    { latest, goal_g, at_goal }: WeightStatusDTO,
    hasReading: boolean,
  ): Omit<WeightGoalStatusProps, 'alert' | 'note'> => {
    if (goal_g === null) {
      return { label: t('weight_goal.set_goal'), muted: true, bar: null };
    }
    if (!latest || !hasReading) {
      return {
        label: latest
          ? t('weight_goal.last_weighed', { date: formatDay(latest.date) })
          : t('overview.no_weight_data'),
        muted: true,
        bar: null,
      };
    }
    const { atGoal, side, grams } = goalDistance(
      latest.weight_g,
      goal_g,
      at_goal,
    );
    const goal = formatWeight(goal_g);
    return {
      label: null,
      bar: {
        distance: side && {
          amount: t('weight_goal.grams', { grams: formatNumber(grams) }),
          side: t(
            side === 'above'
              ? 'weight_goal.above_goal'
              : 'weight_goal.below_goal',
          ),
        },
        ...barPosition(latest.weight_g, goal_g),
        goalLabel: atGoal
          ? t('weight_goal.at_goal', { goal })
          : t('weight_page.goal_line', { weight: goal }),
      },
    };
  };

  return { formatWeight, formatDay, timeReading, trendReading, goalReading };
}
