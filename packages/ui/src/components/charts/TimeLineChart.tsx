import * as React from 'react';
import { cn } from '@/lib/utils';
import { createTimeArea, createTimePath, type TimePoint } from './timePath';
import { TimeLineContext, type TimeLineScale } from './timeLineScale';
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
  /** Whatever else is drawn on the scale, from `TimeLineLayers`. */
  children?: React.ReactNode;
}

/** One reading over time, against a fixed scale. */
const TimeLineChart = React.forwardRef<HTMLDivElement, TimeLineChartProps>(
  (
    { points, from, to, ticks, gapMs, spoken, className, children, ...props },
    ref,
  ) => {
    const min = ticks[0].value;
    const max = ticks[ticks.length - 1].value;
    const gradientId = React.useId();
    const frame = React.useMemo(
      () => ({ from, to, min, max, width: WIDTH, height: HEIGHT }),
      [from, to, min, max],
    );
    const scale = React.useMemo((): TimeLineScale => {
      return {
        points,
        from,
        to,
        pathOf: (line, lineGapMs) => createTimePath(line, frame, lineGapMs),
        viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
        leftOf: (at) => `${((at - from) / (to - from || 1)) * 100}%`,
        bottomOf: (value) => `${((value - min) / (max - min || 1)) * 100}%`,
      };
    }, [points, from, to, min, max, frame]);
    return (
      <div className={cn('time-line-chart', className)} ref={ref} {...props}>
        {ticks.map(({ value, label }) => (
          <span
            key={value}
            className="time-line-chart-tick"
            style={{ bottom: scale.bottomOf(value) }}
            aria-hidden="true"
          >
            {label}
          </span>
        ))}
        <svg
          viewBox={scale.viewBox}
          preserveAspectRatio="none"
          role="img"
          aria-label={spoken}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop className="time-line-chart-fill-top" offset="0%" />
              <stop className="time-line-chart-fill-bottom" offset="100%" />
            </linearGradient>
          </defs>
          <path
            className="time-line-chart-area"
            d={createTimeArea(points, frame, gapMs)}
            fill={`url(#${gradientId})`}
          />
          <path
            className="time-line-chart-line"
            d={scale.pathOf(points, gapMs)}
          />
        </svg>
        <TimeLineContext.Provider value={scale}>
          {children}
        </TimeLineContext.Provider>
      </div>
    );
  },
);

TimeLineChart.displayName = 'TimeLineChart';

export { TimeLineChart, type TimeLineChartProps };
