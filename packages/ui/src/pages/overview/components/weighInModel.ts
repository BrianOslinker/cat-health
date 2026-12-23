import type { WeighInDTO } from 'shared';

/** The box a weight was typed in without. */
export const TYPED_IN = 'typed';

export interface WeighBox {
  key: string;
  /** Null for weights typed in. */
  name: string | null;
  /** Which colour it is drawn in; null for weights typed in. */
  tone: number | null;
}

export const boxKey = (weighIn: WeighInDTO) =>
  weighIn.device_id === null ? TYPED_IN : String(weighIn.device_id);

const BOX_COLORS = [
  'var(--color-primary)',
  'var(--color-secondary)',
  'var(--color-warning)',
];

/** The boxes that took these weights, in the order they were added. */
export function boxesOf(weighIns: readonly WeighInDTO[]): WeighBox[] {
  const names = new Map(
    weighIns.map((weighIn) => [weighIn.device_id, weighIn.device_name]),
  );
  const ids = [...names.keys()]
    .filter((id): id is number => id !== null)
    .sort((a, b) => a - b);
  const boxes: WeighBox[] = ids.map((id, index) => ({
    key: String(id),
    name: names.get(id) ?? null,
    tone: index % BOX_COLORS.length,
  }));
  if (names.has(null)) boxes.push({ key: TYPED_IN, name: null, tone: null });
  return boxes;
}

/** Weigh-ins, newest first, gathered by day. */
export function byDay(
  weighIns: readonly WeighInDTO[],
): { date: string; weighIns: WeighInDTO[] }[] {
  const days = new Map<string, WeighInDTO[]>();
  for (const weighIn of weighIns) {
    const day = days.get(weighIn.date);
    if (day) day.push(weighIn);
    else days.set(weighIn.date, [weighIn]);
  }
  return [...days].map(([date, day]) => ({ date, weighIns: day }));
}

/** The colour a box is drawn in. */
export const boxColor = ({ tone }: WeighBox) =>
  tone === null ? 'var(--color-text-muted)' : BOX_COLORS[tone];
