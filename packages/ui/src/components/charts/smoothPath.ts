/** A place in a chart's own user space. */
export interface Spot {
  x: number;
  y: number;
}

// Fritsch-Carlson monotone cubic Hermite tangents: unlike a plain
// Catmull-Rom fit, this keeps the curve's x strictly non-decreasing (no
// backward loops between unevenly time-spaced points) and never overshoots
// past a point's neighbors (no bumps that aren't in the data).
function monotoneCubicTangents(points: readonly Spot[]): number[] {
  const n = points.length;
  const tangents = new Array(n).fill(0);
  const deltas = new Array(n - 1).fill(0);

  for (let i = 0; i < n - 1; i++) {
    const dx = points[i + 1].x - points[i].x;
    deltas[i] = dx === 0 ? 0 : (points[i + 1].y - points[i].y) / dx;
  }

  tangents[0] = deltas[0];
  tangents[n - 1] = deltas[n - 2];
  for (let i = 1; i < n - 1; i++) {
    tangents[i] =
      deltas[i - 1] * deltas[i] <= 0 ? 0 : (deltas[i - 1] + deltas[i]) / 2;
  }

  for (let i = 0; i < n - 1; i++) {
    const d = deltas[i];
    if (d === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      continue;
    }

    const alpha = tangents[i] / d;
    const beta = tangents[i + 1] / d;
    const magnitude = Math.hypot(alpha, beta);
    if (magnitude > 3) {
      const tau = 3 / magnitude;
      tangents[i] = tau * alpha * d;
      tangents[i + 1] = tau * beta * d;
    }
  }

  return tangents;
}

/** A curve through points in drawing order, as an SVG `d` attribute. */
export function createSmoothLinePath(points: readonly Spot[]): string {
  if (points.length === 0) {
    return '';
  }

  if (points.length === 1) {
    return `M ${points[0].x} ${points[0].y}`;
  }

  const tangents = monotoneCubicTangents(points);
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const h = p1.x - p0.x;

    const cp1x = p0.x + h / 3;
    const cp1y = p0.y + (tangents[i] * h) / 3;
    const cp2x = p1.x - h / 3;
    const cp2y = p1.y - (tangents[i + 1] * h) / 3;

    path += ` C ${cp1x} ${cp1y} ${cp2x} ${cp2y} ${p1.x} ${p1.y}`;
  }

  return path;
}

/** What lies between that curve and the bottom of the chart. */
export function createSmoothAreaPath(
  points: readonly Spot[],
  height: number,
): string {
  const linePath = createSmoothLinePath(points);
  if (!linePath || points.length < 2) {
    return '';
  }

  const last = points[points.length - 1];
  const first = points[0];
  return `${linePath} L ${last.x} ${height} L ${first.x} ${height} Z`;
}
