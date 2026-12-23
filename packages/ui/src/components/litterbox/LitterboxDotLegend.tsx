import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { LitterboxTrendsResponseDTO } from 'shared';
import { cn } from '@/lib/utils';
import type { TranslationKey } from '@/lib/translationKey';
import { DOT_COLORS, type LitterboxDotType } from './litterboxDotColors';
import './LitterboxDotLegend.css';

interface LitterboxDotLegendProps extends React.ComponentProps<'div'> {
  days: LitterboxTrendsResponseDTO['days'];
}

const LABELS = {
  urination: 'litter_box.row_pee',
  defecation: 'litter_box.row_poop',
  no_elimination: 'litter_box.legend_nothing_left',
  unknown: 'litter_box.legend_unknown',
} as const satisfies Record<LitterboxDotType, TranslationKey>;

const TYPES = ['urination', 'defecation', 'no_elimination', 'unknown'] as const;

/** What the marks of a visit timeline mean; only those that appear. */
const LitterboxDotLegend = React.forwardRef<
  HTMLDivElement,
  LitterboxDotLegendProps
>(({ days, className, ...props }, ref) => {
  const { t } = useTranslation();
  const events = days.flatMap((day) => day.events);
  const hasType = (type: LitterboxDotType) =>
    events.some(
      (event) =>
        event.type === type ||
        (event.type === 'both' &&
          (type === 'urination' || type === 'defecation')),
    );

  return (
    <div className={cn('litterbox-dot-legend', className)} ref={ref} {...props}>
      {TYPES.filter(hasType).map((type) => (
        <span key={type}>
          <i style={{ backgroundColor: DOT_COLORS[type] }} /> {t(LABELS[type])}
        </span>
      ))}
      {events.some((event) => event.straining) && (
        <span>
          <i className="ringed" /> {t('litter_box.legend_ringed')}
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
