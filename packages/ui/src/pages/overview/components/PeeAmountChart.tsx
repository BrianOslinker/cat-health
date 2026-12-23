import * as React from 'react';
import { cn } from '@/lib/utils';
import './PeeAmountChart.css';

export interface PeeAmountPoint {
  key: string;
  /** Where in the chart's days it falls, 0 to 1. */
  position: number;
  ml: number;
  uncertain: boolean;
}

interface PeeAmountChartProps extends React.ComponentProps<'div'> {
  points: readonly PeeAmountPoint[];
  /** Top of the scale, a multiple of two ticks. */
  maxMl: number;
  /** Where another box joined, 0 to 1; null when none did. */
  breakPosition: number | null;
  startLabel: string;
  endLabel: string;
  spoken: string;
  legend: { pee: string; uncertain: string; boxesChanged: string };
}

function percent(share: number): string {
  return `${share * 100}%`;
}

/** Each pee as a dot, by day and by estimated amount. */
const PeeAmountChart = React.forwardRef<HTMLDivElement, PeeAmountChartProps>(
  (
    {
      points,
      maxMl,
      breakPosition,
      startLabel,
      endLabel,
      spoken,
      legend,
      className,
      ...props
    },
    ref,
  ) => (
    <div className={cn('pee-amount-chart', className)} ref={ref} {...props}>
      <div className="pee-amount-chart-plot" role="img" aria-label={spoken}>
        {[0, 0.5, 1].map((share) => (
          <span
            key={share}
            className="pee-amount-chart-tick"
            style={{ bottom: percent(share) }}
          >
            {maxMl * share}
          </span>
        ))}
        {breakPosition !== null && (
          <span
            className="pee-amount-chart-break"
            style={{ left: percent(breakPosition) }}
          />
        )}
        {points.map((point) => (
          <i
            key={point.key}
            className={cn('pee-amount-chart-dot', {
              uncertain: point.uncertain,
            })}
            style={{
              left: percent(point.position),
              bottom: percent(point.ml / maxMl),
            }}
          />
        ))}
      </div>
      <div className="pee-amount-chart-axis" aria-hidden="true">
        <span>{startLabel}</span>
        <span>{endLabel}</span>
      </div>
      <div className="pee-amount-chart-legend" aria-hidden="true">
        <span>
          <i className="pee-amount-chart-dot" /> {legend.pee}
        </span>
        {points.some((point) => point.uncertain) && (
          <span>
            <i className="pee-amount-chart-dot uncertain" /> {legend.uncertain}
          </span>
        )}
        {breakPosition !== null && (
          <span>
            <i className="pee-amount-chart-key" /> {legend.boxesChanged}
          </span>
        )}
      </div>
    </div>
  ),
);

PeeAmountChart.displayName = 'PeeAmountChart';

export { type PeeAmountChartProps };
export default PeeAmountChart;
