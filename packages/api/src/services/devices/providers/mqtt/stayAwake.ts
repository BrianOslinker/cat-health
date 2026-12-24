import type { MqttMessageEvent } from '../../EventBus.ts';
import type { MqttPublishOptions } from '../../types.ts';
import {
  CHECK_IN_TOPIC,
  readAsleep,
  readAwake,
  readCheckIn,
  STATUS_TOPIC,
} from './heardBoxes.ts';

/** Under the box's node. While it says `on`, every wake of the box stays up. */
export const MAINTENANCE_TOPIC = 'cmd/maintenance';

const MINUTE_MS = 60_000;
const STAY_MS = 30 * MINUTE_MS;
/** The box's Maintenance Time: how long an `on` then `off` keeps it up. */
const BOX_STAYS_MS = 10 * MINUTE_MS;
const REPEAT_MS = 5 * MINUTE_MS;
const RETRY_MS = 30_000;
/** How long the broker may take to send the app's own `on` back to it. */
const ECHO_WAIT_MS = 3_000;

export class StayAwakeRefused extends Error {
  readonly statusCode = 502;
}

export type StayAwakePhase =
  | { kind: 'off' }
  | { kind: 'waiting' }
  | { kind: 'awake'; untilMs: number };

export interface StayAwakeOptions {
  publish(
    topic: string,
    payload: string,
    options: MqttPublishOptions,
  ): Promise<void>;
  /** `<prefix>/<node>`, the root of everything the box publishes. */
  topicRoot: string;
  warn(message: string): void;
}

/**
 * Keeps one sleeping box up for a while, so its web page can be used. The
 * broker holds an `on` only until the box has read it. From then on it is
 * repeated in passing, each one followed by `off`, so a box that hears no more
 * goes to sleep by itself. It outlives the device's controller, because an `on`
 * left on the broker with nobody to replace it would empty the battery.
 */
export class StayAwake {
  private readonly options: StayAwakeOptions;
  private readonly topic: string;
  private current: StayAwakePhase = { kind: 'off' };
  private boxIsUp = false;
  /** Why the box was up, by its last live check-in. */
  private lastMode: string | null | undefined;
  private timer: NodeJS.Timeout | undefined;
  private echoed: () => void = () => {};
  private isStopped = false;

  constructor(options: StayAwakeOptions) {
    this.options = options;
    this.topic = `${options.topicRoot}/${MAINTENANCE_TOPIC}`;
  }

  phase(): StayAwakePhase {
    return this.current;
  }

  /** Rejects when the broker did not take it; a refused publish is silent. */
  async start(): Promise<void> {
    if (this.current.kind !== 'off') return;
    this.enter({ kind: 'waiting' });
    let giveUp: NodeJS.Timeout | undefined;
    const echo = new Promise<true>((resolve) => {
      this.echoed = () => resolve(true);
    });
    try {
      await this.say('on', true);
      const silence = new Promise<false>((resolve) => {
        giveUp = setTimeout(() => resolve(false), ECHO_WAIT_MS);
      });
      const isTaken = await Promise.race([echo, silence]);
      if (!isTaken) {
        throw new StayAwakeRefused(
          "The broker did not take the message. Check the app's broker permissions",
        );
      }
    } catch (error) {
      this.enter({ kind: 'off' });
      // In case it was taken after all.
      await this.say('off', true).catch(() => {});
      throw error;
    } finally {
      clearTimeout(giveUp);
    }
    if (this.boxIsUp && this.phase().kind === 'waiting') this.boxHasIt();
  }

  /** A box that is up already still sees out its own Maintenance Time. */
  async cancel(): Promise<void> {
    const before = this.current;
    if (before.kind === 'off') return;
    this.enter({ kind: 'off' });
    if (before.kind === 'awake') return;
    try {
      await this.say('off', true);
    } catch (error) {
      if (this.current.kind === 'off') this.enter(before);
      throw error;
    }
  }

  hear(event: MqttMessageEvent): void {
    const { topicRoot } = this.options;
    if (event.topic === this.topic) this.hearCommand(event);
    if (event.topic === `${topicRoot}/${STATUS_TOPIC}`) this.hearStatus(event);
    if (event.topic === `${topicRoot}/${CHECK_IN_TOPIC}`) {
      this.hearCheckIn(event);
    }
  }

  stop(): void {
    this.isStopped = true;
    clearTimeout(this.timer);
  }

  private hearCommand({ payload, retain }: MqttMessageEvent): void {
    if (payload.toString() !== 'on') return;
    if (!retain) {
      this.echoed();
      return;
    }
    if (this.current.kind !== 'off') return;
    this.enter({ kind: 'waiting' });
    if (this.boxIsUp) this.boxHasIt();
  }

  /**
   * A live `online` is not enough to go by: the box says it before it
   * subscribes, and would then find only the `off`. Its check-in comes after.
   */
  private hearStatus({ payload, retain, held }: MqttMessageEvent): void {
    this.boxIsUp = readAwake(payload);
    if (this.current.kind === 'waiting' && this.boxIsUp && retain) {
      this.boxHasIt();
    }
    const fellAsleep = readAsleep(payload) && !retain && !held;
    if (!fellAsleep || this.current.kind !== 'awake') return;
    if (this.lastMode == null || this.lastMode === 'maintenance') {
      this.enter({ kind: 'off' });
      return;
    }
    // It was on its way to sleep and missed the message, so it waits again.
    this.enter({ kind: 'waiting' });
    this.say('on', true).catch((error) => {
      this.warn(error);
      if (this.current.kind === 'waiting') this.enter({ kind: 'off' });
    });
  }

  private hearCheckIn(event: MqttMessageEvent): void {
    const heard = readCheckIn(event, Date.now());
    if (!heard || heard.replayed) return;
    this.boxIsUp = true;
    this.lastMode = heard.checkIn.mode;
    if (this.current.kind === 'waiting') this.boxHasIt();
  }

  /** Takes the `on` off the broker, which the box has read by now. */
  private boxHasIt(): void {
    const started = Date.now();
    const awake: StayAwakePhase = {
      kind: 'awake',
      untilMs: started + STAY_MS,
    };
    this.enter(awake);
    this.scheduleRepeat(awake, started);
    this.say('off', true).catch((error) => {
      this.warn(error);
      if (this.current !== awake || this.isStopped) return;
      this.enter({ kind: 'waiting' });
      this.later(RETRY_MS, () => this.boxHasIt());
    });
  }

  private scheduleRepeat(
    awake: Extract<StayAwakePhase, { kind: 'awake' }>,
    saidAtMs: number,
  ): void {
    const nextMs = saidAtMs + REPEAT_MS;
    if (nextMs + BOX_STAYS_MS > awake.untilMs) {
      this.later(awake.untilMs - Date.now(), () => this.enter({ kind: 'off' }));
      return;
    }
    this.later(nextMs - Date.now(), () => {
      this.scheduleRepeat(awake, nextMs);
      Promise.all([this.say('on', false), this.say('off', false)]).catch(
        (error) => this.warn(error),
      );
    });
  }

  private enter(phase: StayAwakePhase): void {
    clearTimeout(this.timer);
    this.current = phase;
  }

  private later(ms: number, run: () => void): void {
    clearTimeout(this.timer);
    if (this.isStopped) return;
    this.timer = setTimeout(run, ms);
    this.timer.unref();
  }

  private say(word: 'on' | 'off', retain: boolean): Promise<void> {
    return this.options.publish(this.topic, word, { qos: 1, retain });
  }

  private warn(error: unknown): void {
    const reason = error instanceof Error ? error.message : String(error);
    this.options.warn(`${this.topic}: ${reason}`);
  }
}
