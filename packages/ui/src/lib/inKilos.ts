/** A kilo or more reads as kilos: "1.9 kg" rather than "1856 g". */
export function inKilos(
  value: number,
  unit: string | undefined,
): number | null {
  return unit === 'g' && Math.abs(value) >= 1000
    ? Math.round(value / 100) / 10
    : null;
}
