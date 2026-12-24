import type { Static, TSchema } from '@fastify/type-provider-typebox';
import {
  BoxCheckInSchema,
  isValidMqttNode,
  parseWithSchema,
  type BoxCheckIn,
} from 'shared';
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
  /** The one to go by, as `supersedes` picks it. */
  checkIn?: HeardCheckIn;
  /** Whether its latest `stats`, readable or not, was a litter box check-in. */
  isLitterbox?: boolean;
  /** From its status topic, whose will says `offline` for a dropped box. */
  awake?: boolean;
  /** It said `asleep`, and has sent no live check-in since. */
  asleep?: boolean;
}

/** What a message says, or undefined when it is not what `schema` describes. */
export function readJson<T extends TSchema>(
  schema: T,
  payload: Buffer,
): Static<T> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload.toString());
  } catch {
    return undefined;
  }
  return parseWithSchema(schema, parsed);
}

/** The check-in in a message, or undefined when it does not hold one. */
export function readCheckIn(
  { payload, retain, held }: MqttMessageEvent,
  receivedAtMs: number,
): HeardCheckIn | undefined {
  const checkIn = readJson(BoxCheckInSchema, payload);
  if (!checkIn) return undefined;
  return { checkIn, receivedAtMs, replayed: retain || held === true };
}

/**
 * Whether a check-in is to be taken over the one already known. A live one
 * always is: the box corrects its clock moments after it connects, so its later
 * message may name an earlier time. For the same reason a replayed one, which
 * was sent before, never replaces a live one, whatever time it names.
 */
export function supersedes(
  next: HeardCheckIn,
  current: HeardCheckIn | undefined,
): boolean {
  if (!current || !next.replayed) return true;
  if (!current.replayed) return false;
  const nextAt = checkInTimeMs(next.checkIn, next.receivedAtMs);
  const currentAt = checkInTimeMs(current.checkIn, current.receivedAtMs);
  return nextAt !== null && (currentAt === null || nextAt >= currentAt);
}

/** `online` is the only word for awake; a box says `asleep`, its will `offline`. */
export function readAwake(payload: Buffer): boolean {
  return payload.toString() === 'online';
}

/** A box's own word at the end of a connection, which a dropped one lacks. */
export function readAsleep(payload: Buffer): boolean {
  return payload.toString() === 'asleep';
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
      this.boxes.set(node, {
        ...box,
        awake: readAwake(event.payload),
        asleep: readAsleep(event.payload),
      });
      return;
    }
    if (topic !== CHECK_IN_TOPIC) return;
    if (event.payload.length === 0) {
      this.boxes.delete(node);
      return;
    }
    const checkIn = readCheckIn(event, receivedAtMs);
    this.boxes.set(node, {
      ...box,
      isLitterbox: checkIn !== undefined,
      ...(checkIn && supersedes(checkIn, box?.checkIn) ? { checkIn } : {}),
      ...(checkIn && !checkIn.replayed ? { asleep: false } : {}),
    });
  }

  get(node: string): HeardBox | undefined {
    return this.boxes.get(node);
  }

  /** The nodes that check in as litter boxes and can be added as one. */
  litterboxes(): string[] {
    return [...this.boxes]
      .filter(([node, box]) => box.isLitterbox && isValidMqttNode(node))
      .map(([node]) => node);
  }
}
