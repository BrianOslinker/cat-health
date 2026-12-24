import * as React from 'react';
import { cn } from '@/lib/utils';
import './LitterDayGrid.css';

export interface LitterDayColumn {
  key: string;
  pees: number;
  poops: number;
  /** Visits that left next to nothing, and are not among `pees`. */
  smallPees: number;
  tracked: boolean;
  isToday: boolean;
  /** Another box joined on this day. */
  boxesChanged: boolean;
  footer: string;
}

interface LitterDayGridProps extends React.ComponentProps<'div'> {
  columns: readonly LitterDayColumn[];
  peeLabel: string;
  poopLabel: string;
  /** The whole grid in words. */
  spoken: string;
  /** The marks to explain; of these only the ones that appear are. */
  legend: {
    none?: string;
    small: string;
    untracked: string;
    boxesChanged?: string;
  };
}

/** Marks a cell has room for; past that, one mark and the count. */
const MAX_MARKS = { pee: 4, poop: 2 } as const;

/** Pees over poops, a column a day, today last. */
const LitterDayGrid = React.forwardRef<HTMLDivElement, LitterDayGridProps>(
  (
    { columns, peeLabel, poopLabel, spoken, legend, className, ...props },
    ref,
  ) => {
    const pastColumns = columns.filter((column) => !column.isToday);
    const hasNone =
      legend.none !== undefined &&
      pastColumns.some(
        (column) => column.pees + column.smallPees === 0 || column.poops === 0,
      );
    const hasSmall = columns.some((column) => column.smallPees > 0);
    const hasUntracked = columns.some((column) => !column.tracked);
    const hasBreak =
      legend.boxesChanged !== undefined &&
      columns.some((column) => column.boxesChanged);
    const hasLegend = hasNone || hasSmall || hasUntracked || hasBreak;
    return (
      <div className={cn('litter-day-grid', className)} ref={ref} {...props}>
        <div className="litter-day-grid-plot" role="img" aria-label={spoken}>
          <div className="litter-day-grid-labels">
            <span>{peeLabel}</span>
            <span>{poopLabel}</span>
          </div>
          {columns.map((column) => (
            <div
              key={column.key}
              className={cn('litter-day-grid-column', {
                'boxes-changed': column.boxesChanged,
              })}
            >
              {!column.tracked && (
                <span className="litter-day-grid-untracked untracked-pattern" />
              )}
              <Marks
                kind="pee"
                count={column.pees}
                smallCount={column.smallPees}
                showNone={!column.isToday}
              />
              <Marks
                kind="poop"
                count={column.poops}
                showNone={!column.isToday}
              />
              <span
                className={cn('litter-day-grid-footer', {
                  today: column.isToday,
                })}
              >
                {column.footer}
              </span>
            </div>
          ))}
        </div>
        {hasLegend && (
          <div className="litter-day-grid-legend" aria-hidden="true">
            {hasNone && (
              <span>
                <i className="litter-day-grid-none" /> {legend.none}
              </span>
            )}
            {hasSmall && (
              <span>
                <i className="litter-day-grid-mark small" /> {legend.small}
              </span>
            )}
            {hasUntracked && (
              <span>
                <i className="litter-day-grid-key untracked-pattern" />{' '}
                {legend.untracked}
              </span>
            )}
            {hasBreak && (
              <span>
                <i className="litter-day-grid-break" /> {legend.boxesChanged}
              </span>
            )}
          </div>
        )}
      </div>
    );
  },
);

LitterDayGrid.displayName = 'LitterDayGrid';

interface MarksProps {
  kind: 'pee' | 'poop';
  count: number;
  smallCount?: number;
  /** Whether nothing gets a dash; a day still running has nothing yet. */
  showNone: boolean;
}

function Marks({ kind, count, smallCount = 0, showNone }: MarksProps) {
  const isMany = count > 0 && count + smallCount > MAX_MARKS[kind];
  const shown = isMany ? 1 : count;
  const smallShown = Math.min(smallCount, isMany ? 1 : MAX_MARKS[kind]);
  return (
    <span className={cn('litter-day-grid-marks', kind, { many: isMany })}>
      {count + smallCount === 0 && showNone && (
        <i className="litter-day-grid-none" />
      )}
      {Array.from({ length: shown }, (_, index) => (
        <i key={index} className={cn('litter-day-grid-mark', kind)} />
      ))}
      {isMany && <span>{count}</span>}
      {Array.from({ length: smallShown }, (_, index) => (
        <i key={`small-${index}`} className="litter-day-grid-mark small" />
      ))}
    </span>
  );
}

export { type LitterDayGridProps };
export default LitterDayGrid;
