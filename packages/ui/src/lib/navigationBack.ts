import { getStringValue, isRecord } from '@/lib/utils';

export type BackTarget = {
  to: string;
  label: string;
  /** The target is the entry just before this one: go back to it, not onto it. */
  pop?: true;
};

/** Attach to Link / navigate() from non-canonical entry points. */
export function backState(to: string, label: string): { back: BackTarget } {
  return { back: { to, label } };
}

/** `backState` for a link on the target page itself, which stays in history. */
export function popBackState(to: string, label: string): { back: BackTarget } {
  return { back: { to, label, pop: true } };
}

export function parseBackState(state: unknown): BackTarget | undefined {
  if (!isRecord(state)) return undefined;
  const back = state.back;
  if (!isRecord(back)) return undefined;
  const to = getStringValue(back, 'to');
  const label = getStringValue(back, 'label');
  if (to === undefined || label === undefined) return undefined;
  return { to, label, ...(back.pop === true ? { pop: true } : {}) };
}
