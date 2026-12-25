import { useTranslation } from 'react-i18next';
import { formatInTimeZone } from 'date-fns-tz';
import type { LitterSummaryResponseDTO } from 'shared';

import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { formatCalendarDate, parseCalendarDate } from '@/lib/utils';
import type {
  LitterDayColumn,
  LitterDayGridProps,
} from './components/LitterDayGrid';

type GridWording = Pick<
  LitterDayGridProps,
  'columns' | 'peeLabel' | 'poopLabel' | 'spoken' | 'legend'
>;

/**
 * The last `count` days of a summary as the day grid draws and speaks them.
 * The brief grid leaves out the change of boxes, and the key to the dashes: it
 * is for a glance, and the page has room for both.
 */
export function useLitterDayColumns(
  count: number,
  length: 'full' | 'brief' = 'full',
) {
  const { t } = useTranslation();
  const { formatDayMonth, timezone } = useFormatters();

  return ({
    days,
    small_pees,
    boxes_changed_on,
  }: LitterSummaryResponseDTO): GridWording => {
    const shown = days.slice(-count);
    const smallPeesOn = (date: string) =>
      small_pees.filter(
        (timestamp) =>
          formatCalendarDate(new Date(timestamp), timezone) === date,
      ).length;
    const columns = shown.map((day, index): LitterDayColumn => {
      return {
        key: day.date,
        pees: day.pees,
        poops: day.poops,
        smallPees: smallPeesOn(day.date),
        tracked: day.tracked,
        isToday: index === shown.length - 1,
        /* A change today has nothing after it to compare. */
        boxesChanged:
          length === 'full' &&
          index < shown.length - 1 &&
          day.date === boxes_changed_on,
        footer: formatInTimeZone(
          parseCalendarDate(day.date, timezone),
          timezone,
          'd',
        ),
      };
    });
    const spokenDays = shown.toReversed().map((day, index) => {
      const words = {
        date: formatDayMonth(parseCalendarDate(day.date, timezone)),
        pees: day.pees,
        poops: day.poops,
      };
      const small = smallPeesOn(day.date);
      return [
        index === 0
          ? t('litter_box.day_spoken_today', words)
          : day.tracked
            ? t('litter_box.day_spoken', words)
            : t('litter_box.day_spoken_untracked', words),
        ...(small > 0 ? [t('litter_box.day_spoken_small', { small })] : []),
      ].join(', ');
    });
    const added = columns.find((column) => column.boxesChanged);
    return {
      columns,
      peeLabel: t('litter_box.row_pee'),
      poopLabel: t('litter_box.row_poop'),
      spoken: [
        ...spokenDays.map((day) => `${day}.`),
        ...(added
          ? [
              t('litter_box.boxes_changed_spoken', {
                date: formatDayMonth(parseCalendarDate(added.key, timezone)),
              }),
            ]
          : []),
      ].join(' '),
      legend: {
        ...(length === 'full' ? { none: t('litter_box.legend_none') } : {}),
        small: t('litter_box.legend_uncertain'),
        untracked: t('litter_box.legend_untracked'),
      },
    };
  };
}
