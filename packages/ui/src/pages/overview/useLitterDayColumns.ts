import { useTranslation } from 'react-i18next';
import { formatInTimeZone } from 'date-fns-tz';
import type { LitterSummaryResponseDTO } from 'shared';

import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { parseCalendarDate } from '@/lib/utils';
import type {
  LitterDayColumn,
  LitterDayGridProps,
} from './components/LitterDayGrid';

type GridWording = Pick<
  LitterDayGridProps,
  'columns' | 'peeLabel' | 'poopLabel' | 'spoken' | 'legend'
>;

/** With more days than this, dates tell them apart better than weekdays. */
const WORDED_TODAY_MAX = 8;

/** The last `count` days of a summary as the day grid draws and speaks them. */
export function useLitterDayColumns(count: number) {
  const { t } = useTranslation();
  const { dateFnsLocale, formatDayMonth, timezone } = useFormatters();

  const footerOf = (at: Date, isToday: boolean) => {
    if (count > WORDED_TODAY_MAX) return formatInTimeZone(at, timezone, 'd');
    if (isToday) return t('litter_box.today');
    return formatInTimeZone(at, timezone, 'EEEEE', { locale: dateFnsLocale });
  };

  return ({
    days,
    boxes_changed_on,
  }: LitterSummaryResponseDTO): GridWording => {
    const shown = days.slice(-count);
    const columns = shown.map((day, index): LitterDayColumn => {
      const isToday = index === shown.length - 1;
      const at = parseCalendarDate(day.date, timezone);
      return {
        key: day.date,
        pees: day.pees,
        poops: day.poops,
        tracked: day.tracked,
        isToday,
        boxesChanged: day.date === boxes_changed_on,
        footer: footerOf(at, isToday),
      };
    });
    const spokenDays = shown.toReversed().map((day, index) => {
      const words = {
        date: formatDayMonth(parseCalendarDate(day.date, timezone)),
        pees: day.pees,
        poops: day.poops,
      };
      if (index === 0) return t('litter_box.day_spoken_today', words);
      return day.tracked
        ? t('litter_box.day_spoken', words)
        : t('litter_box.day_spoken_untracked', words);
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
        none: t('litter_box.legend_none'),
        untracked: t('litter_box.legend_untracked'),
        boxesChanged: t('litter_box.legend_boxes_changed'),
      },
    };
  };
}
