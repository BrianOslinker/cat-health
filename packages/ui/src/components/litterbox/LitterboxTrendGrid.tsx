import * as React from 'react';
import { format, getDate, isSameDay, startOfWeek, type Locale } from 'date-fns';
import type { LitterboxTrendsResponseDTO } from 'shared';
import LitterboxDotGrid, {
  type LitterboxDotGridColumn,
  type LitterboxDotGridColumnFooterVariant,
} from './LitterboxDotGrid';
import type { LitterMarkKind } from './LitterMark';
import { visitMarks } from './visitMarks';
import { parseCalendarDate } from '@/lib/utils';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';

const DOT_PRIORITY: Record<LitterMarkKind, number> = {
  unknown: 0,
  poop: 1,
  pee: 2,
  small: 3,
  nothing: 4,
};

function getColumnFooterLabel(
  date: Date,
  locale: Locale,
): { text: string; variant: LitterboxDotGridColumnFooterVariant } {
  if (getDate(date) === 1) {
    return {
      text: format(date, 'MMM', { locale }).toUpperCase(),
      variant: 'month',
    };
  }

  if (isSameDay(date, startOfWeek(date, { locale }))) {
    return {
      text: format(date, 'd'),
      variant: 'date',
    };
  }

  return {
    text: format(date, 'EEEEE', { locale }),
    variant: 'dow',
  };
}

function createLitterboxDotColumns(
  days: LitterboxTrendsResponseDTO['days'],
  showColumnLabels: boolean,
  locale: Locale,
  timezone: string,
  formatDateLabel: (date: Date, style?: 'short' | 'medium') => string,
  boxesChangedOn: string | null,
): LitterboxDotGridColumn[] {
  return days.map((day) => {
    const dots = day.events.flatMap(visitMarks);
    dots.sort((a, b) => DOT_PRIORITY[a.kind] - DOT_PRIORITY[b.kind]);
    const date = parseCalendarDate(day.date, timezone);

    return {
      key: day.date,
      label: `${formatDateLabel(date, 'medium')}: ${dots.length} visits`,
      dots,
      tracked: day.tracked,
      boxesChanged: day.date === boxesChangedOn,
      ...(showColumnLabels
        ? { footer: getColumnFooterLabel(date, locale) }
        : {}),
    };
  });
}

interface LitterboxTrendGridProps extends Omit<
  React.ComponentProps<typeof LitterboxDotGrid>,
  'columns'
> {
  days: LitterboxTrendsResponseDTO['days'];
  showColumnLabels?: boolean;
  /** The day another box joined, or null. */
  boxesChangedOn?: string | null;
  locale?: Locale;
}

const LitterboxTrendGrid = React.forwardRef<
  HTMLDivElement,
  LitterboxTrendGridProps
>(
  (
    {
      days,
      showColumnLabels = false,
      boxesChangedOn = null,
      locale: localeProp,
      ...props
    },
    ref,
  ) => {
    const { dateFnsLocale, formatDate, timezone } = useFormatters();
    const locale = localeProp ?? dateFnsLocale;
    const columns = React.useMemo(
      () =>
        createLitterboxDotColumns(
          days,
          showColumnLabels,
          locale,
          timezone,
          (date, style) => formatDate(date, style ?? 'medium'),
          boxesChangedOn,
        ),
      [boxesChangedOn, days, formatDate, locale, showColumnLabels, timezone],
    );
    return <LitterboxDotGrid ref={ref} columns={columns} {...props} />;
  },
);

LitterboxTrendGrid.displayName = 'LitterboxTrendGrid';

export { type LitterboxTrendGridProps };
export default LitterboxTrendGrid;
