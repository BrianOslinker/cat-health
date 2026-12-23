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

/** Columns past this are too narrow for the word "Today". */
const WORDED_TODAY_MAX = 8;

/** The last `count` days of a summary as the day grid draws and speaks them. */
export function useLitterDayColumns(count: number) {
  const { t } = useTranslation();
  const { dateFnsLocale, formatDayMonth, timezone } = useFormatters();

  return ({ days, box_added_on }: LitterSummaryResponseDTO): GridWording => {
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
        boxAdded: day.date === box_added_on,
        footer:
          isToday && count <= WORDED_TODAY_MAX
            ? t('litter_box.today')
            : formatInTimeZone(at, timezone, 'EEEEE', {
                locale: dateFnsLocale,
              }),
      };
    });
    const spokenDays = shown.map((day) => {
      const words = {
        date: formatDayMonth(parseCalendarDate(day.date, timezone)),
        pees: day.pees,
        poops: day.poops,
      };
      return day.tracked
        ? t('litter_box.day_spoken', words)
        : t('litter_box.day_spoken_untracked', words);
    });
    const added = columns.find((column) => column.boxAdded);
    return {
      columns,
      peeLabel: t('litter_box.row_pee'),
      poopLabel: t('litter_box.row_poop'),
      spoken: [
        ...spokenDays.map((day) => `${day}.`),
        ...(added
          ? [
              t('litter_box.box_added_spoken', {
                date: formatDayMonth(parseCalendarDate(added.key, timezone)),
              }),
            ]
          : []),
      ].join(' '),
      legend: {
        none: t('litter_box.legend_none'),
        untracked: t('litter_box.legend_untracked'),
        boxAdded: t('litter_box.legend_box_added'),
      },
    };
  };
}
