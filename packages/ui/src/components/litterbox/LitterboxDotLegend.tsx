import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { LitterboxTrendsResponseDTO } from 'shared';
import { cn } from '@/lib/utils';
import type { TranslationKey } from '@/lib/translationKey';
import LitterMark, { type LitterMarkKind } from './LitterMark';
import { visitMarks } from './visitMarks';
import './LitterboxDotLegend.css';

interface LitterboxDotLegendProps extends React.ComponentProps<'div'> {
  days: LitterboxTrendsResponseDTO['days'];
  /** The day another box joined, or null. */
  boxesChangedOn?: string | null;
}

const KEY: readonly { mark: LitterMarkKind; label: TranslationKey }[] = [
  { mark: 'pee', label: 'litter_box.row_pee' },
  { mark: 'poop', label: 'litter_box.row_poop' },
  { mark: 'small', label: 'litter_box.legend_uncertain' },
  { mark: 'nothing', label: 'litter_box.legend_nothing_left' },
  { mark: 'unknown', label: 'litter_box.legend_unknown' },
];

/** What the marks of a visit timeline mean; only those that appear. */
const LitterboxDotLegend = React.forwardRef<
  HTMLDivElement,
  LitterboxDotLegendProps
>(({ days, boxesChangedOn = null, className, ...props }, ref) => {
  const { t } = useTranslation();
  const marks = days.flatMap((day) => day.events.flatMap(visitMarks));
  const shown = new Set(marks.map(({ kind }) => kind));

  return (
    <div className={cn('litterbox-dot-legend', className)} ref={ref} {...props}>
      {KEY.filter(({ mark }) => shown.has(mark)).map(({ mark, label }) => (
        <span key={mark}>
          <LitterMark kind={mark} /> {t(label)}
        </span>
      ))}
      {marks.some(({ isRinged }) => isRinged) && (
        <span>
          <LitterMark kind="poop" isRinged /> {t('litter_box.legend_ringed')}
        </span>
      )}
      {days.some((day) => !day.tracked) && (
        <span>
          <i className="untracked-pattern" /> {t('litter_box.legend_untracked')}
        </span>
      )}
      {days.some((day) => day.date === boxesChangedOn) && (
        <span>
          <i className="boxes-changed" /> {t('litter_box.legend_boxes_changed')}
        </span>
      )}
    </div>
  );
});

LitterboxDotLegend.displayName = 'LitterboxDotLegend';

export { type LitterboxDotLegendProps };
export default LitterboxDotLegend;
