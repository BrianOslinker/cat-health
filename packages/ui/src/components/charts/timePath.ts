export interface TimePoint {
  /** Epoch ms. */
  at: number;
  value: number;
}

export interface TimeFrame {
  from: number;
  to: number;
  min: number;
  max: number;
  width: number;
  height: number;
}

/**
 * A line through points placed by their time, as an SVG `d` attribute. It
 * breaks where two points are more than `gapMs` apart, so missing readings are
 * not drawn as if they were known. A point on its own is a line of no length,
 * which a round cap draws as a dot.
 */
export function createTimePath(
  points: readonly TimePoint[],
  { from, to, min, max, width, height }: TimeFrame,
  gapMs: number,
): string {
  const span = to - from || 1;
  const range = max - min || 1;
  const place = ({ at, value }: TimePoint) => {
    const x = ((at - from) / span) * width;
    const held = Math.min(Math.max(value, min), max);
    const y = height - ((held - min) / range) * height;
    return `${x.toFixed(2)} ${y.toFixed(2)}`;
  };
  return points
    .map((point, i) => {
      const joined = i > 0 && point.at - points[i - 1].at <= gapMs;
      const spot = place(point);
      return joined ? `L ${spot}` : `M ${spot} L ${spot}`;
    })
    .join(' ');
}
