/**
 * How much a squatting cat sways slowly, against how much it wobbles faster: the
 * spectrum of the middle 6 s of the squat, below 0.45 Hz over 0.8-4 Hz.
 * The bands and lengths belong to the line in `analyzeVisit.ts`, which was
 * fitted on this measure: change them only together.
 */
const WINDOW_S = 6;
const EDGE_S = 0.3; // the cat still settling, or already getting up
const SLOW_BELOW_HZ = 0.45;
const FAST_HZ = { from: 0.8, to: 4 };
const TAPERS = 3;

/** Null when the squat is too short, or sampled too slowly, to tell. */
export function slowSway(
  weightsG: number[],
  period: { start: number; end: number },
  hz: number,
): number | null {
  if (hz < 2 * FAST_HZ.to) return null;
  const edge = Math.round(EDGE_S * hz);
  const squat = weightsG.slice(period.start + edge, period.end - edge);
  const size = Math.round(WINDOW_S * hz);
  if (squat.length < size) return null;
  const from = Math.floor((squat.length - size) / 2);

  const slow: number[] = [];
  const fast: number[] = [];
  spectrum(withoutTrend(squat.slice(from, from + size))).forEach((power, k) => {
    const frequency = ((k + 1) * hz) / size;
    if (frequency < SLOW_BELOW_HZ) slow.push(power);
    if (frequency > FAST_HZ.from && frequency < FAST_HZ.to) fast.push(power);
  });
  const ratio = mean(slow) / mean(fast);
  return Number.isFinite(ratio) && ratio > 0 ? Math.sqrt(ratio) : null;
}

const mean = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

const dot = (a: number[], b: number[]) =>
  a.reduce((sum, value, i) => sum + value * b[i], 0);

/** Takes out the mean, a steady drift and a slow bend. */
function withoutTrend(values: number[]): number[] {
  const line = values.map((_, i) => (2 * i) / (values.length - 1) - 1);
  const bend = mean(line.map((t) => t * t));
  const shapes = [line.map(() => 1), line, line.map((t) => t * t - bend)];
  return shapes.reduce((left, shape) => {
    const size = dot(left, shape) / dot(shape, shape);
    return left.map((value, i) => value - size * shape[i]);
  }, values);
}

/** Power at 1, 2, ... whole waves per window, averaged over sine tapers. */
function spectrum(values: number[]): number[] {
  const n = values.length;
  const tapered = Array.from({ length: TAPERS }, (_, k) =>
    values.map(
      (value, i) => value * Math.sin((Math.PI * (k + 1) * (i + 1)) / (n + 1)),
    ),
  );
  return Array.from({ length: Math.floor(n / 2) - 1 }, (_, q) => {
    const turn = (2 * Math.PI * (q + 1)) / n;
    return mean(
      tapered.map((taper) => {
        const re = taper.reduce((s, v, i) => s + v * Math.cos(turn * i), 0);
        const im = taper.reduce((s, v, i) => s + v * Math.sin(turn * i), 0);
        return re * re + im * im;
      }),
    );
  });
}
