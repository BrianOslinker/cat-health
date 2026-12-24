import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type {
  LitterboxTrendsResponseDTO,
  LitterboxUseEliminationType,
} from 'shared';
import { cn } from '@/lib/utils';
import type { TranslationKey } from '@/lib/translationKey';
import LitterMark, { type LitterMarkKind } from './LitterMark';
import './LitterboxDotLegend.css';

interface LitterboxDotLegendProps extends React.ComponentProps<'div'> {
  days: LitterboxTrendsResponseDTO['days'];
}

const KEY: readonly {
  mark: LitterMarkKind;
  types: readonly LitterboxUseEliminationType[];
  label: TranslationKey;
}[] = [
  { mark: 'pee', types: ['urination', 'both'], label: 'litter_box.row_pee' },
  { mark: 'poop', types: ['defecation', 'both'], label: 'litter_box.row_poop' },
  {
    mark: 'small',
    types: ['no_elimination'],
    label: 'litter_box.legend_nothing_left',
  },
  { mark: 'unknown', types: ['unknown'], label: 'litter_box.legend_unknown' },
];

/** What the marks of a visit timeline mean; only those that appear. */
const LitterboxDotLegend = React.forwardRef<
  HTMLDivElement,
  LitterboxDotLegendProps
>(({ days, className, ...props }, ref) => {
  const { t } = useTranslation();
  const events = days.flatMap((day) => day.events);
  const hasAny = (types: readonly LitterboxUseEliminationType[]) =>
    events.some(({ type }) => types.includes(type));

  return (
    <div className={cn('litterbox-dot-legend', className)} ref={ref} {...props}>
      {KEY.filter(({ types }) => hasAny(types)).map(({ mark, label }) => (
        <span key={mark}>
          <LitterMark kind={mark} /> {t(label)}
        </span>
      ))}
      {events.some((event) => event.straining) && (
        <span>
          <LitterMark kind="pee" isRinged /> {t('litter_box.legend_ringed')}
        </span>
      )}
      {days.some((day) => !day.tracked) && (
        <span>
          <i className="untracked-pattern" /> {t('litter_box.legend_untracked')}
        </span>
      )}
    </div>
  );
});

LitterboxDotLegend.displayName = 'LitterboxDotLegend';

export { type LitterboxDotLegendProps };
export default LitterboxDotLegend;
