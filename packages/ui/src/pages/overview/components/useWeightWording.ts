import { useTranslation } from 'react-i18next';
import type { WeightStatusDTO } from 'shared';

import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import type { TranslationKey } from '@/lib/translationKey';
import { formatCalendarDate, parseCalendarDate } from '@/lib/utils';
import {
  barPosition,
  goalDistance,
  type GoalDistance,
} from '../weightGoalModel';
import type { WeightGoalStatusProps } from './WeightGoalStatus';

const DISTANCE_KEYS = {
  at_goal: 'weight_goal.at_goal',
  at_goal_above: 'weight_goal.at_goal_above',
  at_goal_below: 'weight_goal.at_goal_below',
  above: 'weight_goal.above_goal',
  below: 'weight_goal.below_goal',
} as const satisfies Record<GoalDistance['kind'], TranslationKey>;

/** How the Overview card and the weight page say a weight and its goal. */
export function useWeightWording() {
  const { t } = useTranslation();
  const { formatDate, formatDayMonth, formatNumber, timezone } =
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
    const { kind, grams } = goalDistance(latest.weight_g, goal_g, at_goal);
    return {
      label: t(DISTANCE_KEYS[kind], { grams: formatNumber(grams) }),
      bar: {
        ...barPosition(latest.weight_g, goal_g),
        goalLabel: t('weight_page.goal_line', { weight: formatWeight(goal_g) }),
      },
    };
  };

  return { formatWeight, formatDay, goalReading };
}
