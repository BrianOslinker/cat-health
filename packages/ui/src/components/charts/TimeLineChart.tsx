import * as React from 'react';
import { cn } from '@/lib/utils';
import { createTimePath, type TimePoint } from './timePath';
import './TimeLineChart.css';

const WIDTH = 400;
const HEIGHT = 100;

interface TimeLineChartProps extends React.ComponentProps<'div'> {
  points: readonly TimePoint[];
  from: number;
  to: number;
  /** The scale's lines, lowest first; the ends are the chart's edges. */
  ticks: readonly { value: number; label: string }[];
  gapMs: number;
  /** What the chart says, for those who cannot see it. */
  spoken: string;
}

/** One reading over time, against a fixed scale. */
const TimeLineChart = React.forwardRef<HTMLDivElement, TimeLineChartProps>(
  ({ points, from, to, ticks, gapMs, spoken, className, ...props }, ref) => {
    const min = ticks[0].value;
    const max = ticks[ticks.length - 1].value;
    return (
      <div
        className={cn('time-line-chart', className)}
        ref={ref}
        role="img"
        aria-label={spoken}
        {...props}
      >
        {ticks.map(({ value, label }) => (
          <span
            key={value}
            className="time-line-chart-tick"
            style={{ bottom: `${((value - min) / (max - min)) * 100}%` }}
          >
            {label}
          </span>
        ))}
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
          <path
            d={createTimePath(
              points,
              { from, to, min, max, width: WIDTH, height: HEIGHT },
              gapMs,
            )}
          />
        </svg>
      </div>
    );
  },
);

TimeLineChart.displayName = 'TimeLineChart';

export { TimeLineChart, type TimeLineChartProps };
