import * as React from 'react';
import { useTimeLineScale } from './timeLineScale';
import type { TimePoint } from './timePath';

/** A dotted line for what is expected rather than measured. */
export function TimeLineEstimate({ line }: { line: readonly TimePoint[] }) {
  const { pathOf, viewBox } = useTimeLineScale();
  return (
    <svg
      className="time-line-chart-estimate"
      viewBox={viewBox}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={pathOf(line, Infinity)} />
    </svg>
  );
}

interface TimeLineMarksProps {
  times: readonly number[];
  icon: React.ReactNode;
}

/** An upright line with an icon at each moment something happened. */
export function TimeLineMarks({ times, icon }: TimeLineMarksProps) {
  const { leftOf } = useTimeLineScale();
  return times.map((at) => (
    <span
      key={at}
      className="time-line-chart-mark"
      style={{ left: leftOf(at) }}
      aria-hidden="true"
    >
      {icon}
    </span>
  ));
}

interface TimeLineReaderProps {
  /** What can be picked, oldest first; the line's own points when left out. */
  points?: readonly TimePoint[];
  /** The time of the point being read, or null. */
  at: number | null;
  onRead: (at: number | null) => void;
  label: string;
  /** What the point says, read out in place of its number. */
  valueText: string;
  /** The colour of the point picked; the line's own when left out. */
  color?: string;
}

/**
 * Picks the point nearest the pointer. A mouse lets go when it leaves; a tap
 * stays. The arrow keys step from point to point.
 */
export function TimeLineReader({
  points: pickable,
  at,
  onRead,
  label,
  valueText,
  color,
}: TimeLineReaderProps) {
  const scale = useTimeLineScale();
  const { from, to, leftOf, bottomOf } = scale;
  const points = pickable ?? scale.points;
  const last = points.length - 1;
  const index = points.findIndex((point) => point.at === at);
  const picked = points.at(index === -1 ? points.length : index);

  const readAt = (event: React.PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    if (width === 0) return;
    const time = from + ((event.clientX - left) / width) * (to - from);
    onRead(nearest(points, time));
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const current = index === -1 ? last : index;
    const targets = new Map([
      ['ArrowLeft', index === -1 ? last : Math.max(current - 1, 0)],
      ['ArrowRight', Math.min(current + 1, last)],
      ['Home', 0],
      ['End', last],
    ]);
    const target = targets.get(event.key);
    if (target === undefined) return;
    event.preventDefault();
    onRead(points[target]?.at ?? null);
  };

  return (
    <div
      className="time-line-chart-reader"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={index === -1 ? last : index}
      aria-valuetext={valueText}
      onPointerDown={readAt}
      onPointerMove={readAt}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') onRead(null);
      }}
      onKeyDown={handleKeyDown}
    >
      {picked && (
        <>
          <span
            className="time-line-chart-crosshair"
            style={{ left: leftOf(picked.at) }}
          />
          <span
            className="time-line-chart-dot"
            style={{
              left: leftOf(picked.at),
              bottom: bottomOf(picked.value),
              background: color,
            }}
          />
        </>
      )}
    </div>
  );
}

function nearest(points: readonly TimePoint[], time: number): number | null {
  let best: number | null = null;
  for (const { at } of points) {
    if (best === null || Math.abs(at - time) < Math.abs(best - time)) best = at;
  }
  return best;
}

/** A dot at each reading, beside the line drawn through the chart's points. */
export function TimeLineDots({
  points,
  color,
}: {
  points: readonly TimePoint[];
  /** A CSS colour; the line's own when left out. */
  color?: string;
}) {
  const { pathOf, viewBox } = useTimeLineScale();
  /* No two points are within a gap below zero, so none are joined. */
  const dots = pathOf(points, -1);
  return (
    <svg
      className="time-line-chart-dots"
      style={{ color }}
      viewBox={viewBox}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path className="time-line-chart-dots-ring" d={dots} />
      <path d={dots} />
    </svg>
  );
}

/** A level across the chart, such as a target, with its name. */
export function TimeLineLevel({
  value,
  label,
}: {
  value: number;
  label: string;
}) {
  const { bottomOf } = useTimeLineScale();
  return (
    <span
      className="time-line-chart-level"
      style={{ bottom: bottomOf(value) }}
      aria-hidden="true"
    >
      <span>{label}</span>
    </span>
  );
}
