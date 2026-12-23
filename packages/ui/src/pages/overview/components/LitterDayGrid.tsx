import * as React from 'react';
import { cn } from '@/lib/utils';
import './LitterDayGrid.css';

export interface LitterDayColumn {
  key: string;
  pees: number;
  poops: number;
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
  /** Only the marks that appear; an absent one is null. */
  legend: { none: string; untracked: string; boxesChanged: string };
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
    const hasNone = pastColumns.some(
      (column) => column.pees === 0 || column.poops === 0,
    );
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
        <div className="litter-day-grid-legend" aria-hidden="true">
          {hasNone && (
            <span>
              <i className="litter-day-grid-none" /> {legend.none}
            </span>
          )}
          {columns.some((column) => !column.tracked) && (
            <span>
              <i className="litter-day-grid-key untracked-pattern" />{' '}
              {legend.untracked}
            </span>
          )}
          {columns.some((column) => column.boxesChanged) && (
            <span>
              <i className="litter-day-grid-break" /> {legend.boxesChanged}
            </span>
          )}
        </div>
      </div>
    );
  },
);

LitterDayGrid.displayName = 'LitterDayGrid';

interface MarksProps {
  kind: 'pee' | 'poop';
  count: number;
  /** Whether nothing gets a dash; a day still running has nothing yet. */
  showNone: boolean;
}

function Marks({ kind, count, showNone }: MarksProps) {
  const isMany = count > MAX_MARKS[kind];
  const shown = isMany ? 1 : count;
  return (
    <span className={cn('litter-day-grid-marks', kind, { many: isMany })}>
      {count === 0 && showNone && <i className="litter-day-grid-none" />}
      {Array.from({ length: shown }, (_, index) => (
        <i key={index} className={cn('litter-day-grid-mark', kind)} />
      ))}
      {isMany && <span>{count}</span>}
    </span>
  );
}

export { type LitterDayGridProps };
export default LitterDayGrid;
