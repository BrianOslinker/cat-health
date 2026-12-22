import type { BoxCheckIn } from 'shared';

/** Spare time after the second missed check-in before a box counts as offline. */
const OFFLINE_GRACE_MS = 15 * 60_000;
/** A box clock further ahead of ours than this is not set right. */
const MAX_CLOCK_LEAD_MS = 5 * 60_000;

/** The last time a sleeping box was heard from, and when to expect it next. */
export interface BoxContact {
  /** On the box's clock where it has one, so a late delivery is not news. */
  atMs: number;
  heartbeatS: number;
  /** Connected to the broker now, as far as the box or its will last said. */
  awake: boolean;
}

/**
 * The contact after a check-in; `previous` itself when it adds nothing. It
 * never moves back: a live check-in dated earlier, by a box that has just
 * corrected its clock, changes only the interval.
 * `retained` is any check-in that may be old: replayed by the broker, or held
 * by it while the app was off. One of those without a usable time says nothing
 * about when the box was last there.
 */
export function contactFrom(
  checkIn: BoxCheckIn,
  receivedAtMs: number,
  retained: boolean,
  previous: BoxContact | null,
): BoxContact | null {
  const sentAtMs = checkInTimeMs(checkIn, receivedAtMs);
  if (sentAtMs === null && retained) return previous;

  const atMs = sentAtMs ?? receivedAtMs;
  if (retained && previous && atMs < previous.atMs) return previous;
  return {
    atMs: Math.max(atMs, previous?.atMs ?? atMs),
    heartbeatS: checkIn.heartbeat_s,
    awake: retained ? (previous?.awake ?? false) : true,
  };
}

/** When the box says it checked in, or null while its clock cannot be right. */
export function checkInTimeMs(
  { at }: BoxCheckIn,
  receivedAtMs: number,
): number | null {
  if (at === null || !isPlausible(at * 1000, receivedAtMs)) return null;
  return at * 1000;
}

/**
 * The contact after a visit record. The box was there when the visit ended,
 * which is all an old record proves, so its arrival never counts.
 */
export function contactFromVisit(
  endedAtMs: number,
  receivedAtMs: number,
  previous: BoxContact,
): BoxContact {
  if (!isPlausible(endedAtMs, receivedAtMs)) return previous;
  return endedAtMs > previous.atMs
    ? { ...previous, atMs: endedAtMs }
    : previous;
}

function isPlausible(atMs: number, receivedAtMs: number): boolean {
  return atMs <= receivedAtMs + MAX_CLOCK_LEAD_MS;
}

export function nextCheckInMs(contact: BoxContact): number {
  return contact.atMs + contact.heartbeatS * 1000;
}

/** Two check-ins missed, and then some. */
export function offlineAtMs(contact: BoxContact): number {
  return contact.atMs + 2 * contact.heartbeatS * 1000 + OFFLINE_GRACE_MS;
}
