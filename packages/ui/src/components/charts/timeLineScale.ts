import * as React from 'react';
import type { TimePoint } from './timePath';

/** Where a layer of a `TimeLineChart` finds its place. */
export interface TimeLineScale {
  points: readonly TimePoint[];
  from: number;
  to: number;
  /** A line in the chart's own user space, as an SVG `d`. */
  pathOf: (line: readonly TimePoint[], gapMs: number) => string;
  viewBox: string;
  leftOf: (at: number) => string;
  bottomOf: (value: number) => string;
}

export const TimeLineContext = React.createContext<TimeLineScale | null>(null);

/** The scale a layer is drawn against. Throws outside a `TimeLineChart`. */
export function useTimeLineScale(): TimeLineScale {
  const scale = React.useContext(TimeLineContext);
  if (scale === null) {
    throw new Error('A layer must be rendered inside a <TimeLineChart>.');
  }
  return scale;
}
