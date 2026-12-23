import * as React from 'react';
import { cn } from '@/lib/utils';
import { createTimePath, type TimePoint } from './timePath';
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
    const scale = React.useMemo((): TimeLineScale => {
      const frame = { from, to, min, max, width: WIDTH, height: HEIGHT };
      return {
        points,
        from,
        to,
        pathOf: (line, lineGapMs) => createTimePath(line, frame, lineGapMs),
        viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
        leftOf: (at) => `${((at - from) / (to - from || 1)) * 100}%`,
        bottomOf: (value) => `${((value - min) / (max - min || 1)) * 100}%`,
      };
    }, [points, from, to, min, max]);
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
          <path d={scale.pathOf(points, gapMs)} />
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
