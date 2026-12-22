import { BoxCheckInSchema, parseWithSchema, type BoxCheckIn } from 'shared';
import type { MqttMessageEvent } from '../../EventBus.ts';
import { checkInTimeMs } from './boxContact.ts';

export const CHECK_IN_TOPIC = 'stats';
export const STATUS_TOPIC = 'status';

export interface HeardCheckIn {
  checkIn: BoxCheckIn;
  receivedAtMs: number;
  /** It may be old: the broker retained it, or held it while the app was off. */
  replayed: boolean;
}

/** What a node last said about itself. */
export interface HeardBox {
  checkIn?: HeardCheckIn;
  /** From its status topic, whose will says `offline` for a dropped box. */
  awake?: boolean;
}

/** The check-in in a message, or undefined when it does not hold one. */
export function readCheckIn(
  { payload, retain, held }: MqttMessageEvent,
  receivedAtMs: number,
): HeardCheckIn | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload.toString());
  } catch {
    return undefined;
  }
  const checkIn = parseWithSchema(BoxCheckInSchema, parsed);
  if (!checkIn) return undefined;
  return { checkIn, receivedAtMs, replayed: retain || held === true };
}

/** Whether a check-in is to be taken over the one already known. */
export function supersedes(
  next: HeardCheckIn,
  current: HeardCheckIn | undefined,
): boolean {
  if (!current) return true;
  const nextAt = checkInTimeMs(next.checkIn, next.receivedAtMs);
  const currentAt = checkInTimeMs(current.checkIn, current.receivedAtMs);
  if (nextAt !== null && currentAt !== null) return nextAt >= currentAt;
  return nextAt !== null || !next.replayed;
}

/** `online` is the only word for awake; a box says `asleep`, its will `offline`. */
export function readAwake(payload: Buffer): boolean {
  return payload.toString() === 'online';
}

/**
 * What every node under an account's prefix last said. The broker replays its
 * retained messages once per connection, so this is where discovery looks, and
 * what a box added or edited later is handed.
 */
export class HeardBoxes {
  private readonly boxes = new Map<string, HeardBox>();
  private readonly root: string;

  constructor(topicPrefix: string) {
    this.root = `${topicPrefix}/`;
  }

  note(event: MqttMessageEvent, receivedAtMs: number): void {
    if (!event.topic.startsWith(this.root)) return;
    const [node, topic, ...rest] = event.topic
      .slice(this.root.length)
      .split('/');
    if (rest.length > 0) return;

    const box = this.boxes.get(node);
    if (topic === STATUS_TOPIC) {
      this.boxes.set(node, { ...box, awake: readAwake(event.payload) });
      return;
    }
    if (topic !== CHECK_IN_TOPIC) return;
    if (event.payload.length === 0) {
      this.boxes.delete(node);
      return;
    }
    const checkIn = readCheckIn(event, receivedAtMs);
    if (checkIn && supersedes(checkIn, box?.checkIn)) {
      this.boxes.set(node, { ...box, checkIn });
    }
  }

  get(node: string): HeardBox | undefined {
    return this.boxes.get(node);
  }

  /** The nodes that have checked in as litter boxes. */
  litterboxes(): string[] {
    return [...this.boxes]
      .filter(([, box]) => box.checkIn !== undefined)
      .map(([node]) => node);
  }
}
