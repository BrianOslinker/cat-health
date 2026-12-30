import { sql } from 'kysely';
import { decodeLitterboxVisitFrame, type DeviceSignal } from 'shared';
import { baseUnstableSignal } from '../../../litterbox/baseUnstableSignal.ts';
import {
  boxLevelSignals,
  capacity,
} from '../../../litterbox/boxLevelSignals.ts';
import { scaleFaultSignal } from '../../../litterbox/scaleFaultSignal.ts';
import { LitterboxVisitTracker } from '../../../litterbox/LitterboxVisitTracker.ts';
import type { MqttMessageEvent } from '../../EventBus.ts';
import type {
  CatWeightHolder,
  Device,
  HeldCatWeight,
  ProviderDeps,
} from '../../types.ts';
import {
  BaseESPHomeController,
  type ReconnectConfig,
} from './BaseESPHomeController.ts';
import { DEEP_CLEAN_BINDINGS, readSchedule } from './scheduleBindings.ts';

const SENSORS = {
  ACTIVITY: 'activity',
  UNFILTERED_WEIGHT: 'unfiltered_weight',
  WASTE_WEIGHT: 'waste_weight',
  LITTER_REMAINING: 'litter_remaining',
  LITTER_LEVEL: 'litter_level',
  LITTER_FULL: 'full_litter_weight',
  VISITS: 'visits_since_clean',
  SCALE_PROBLEM: 'scale_problem',
  BASE_STABILITY: 'base_stability',
} as const;

const RESET_CLEAN = 'reset_clean';
/** The box waits up to 10 s to be still before it acts on the button. */
const RESET_WITHIN_MS = 30_000;

const DAILY_VISITS = ' Daily Visits';

/** The device publishes its visit record on this topic under its node. */
const VISIT_RECORD_TOPIC = 'visit/last';

const TUNING: ReconnectConfig = {
  initialDelayMs: 1000,
  maxDelayMs: 30000,
  pingIntervalMs: 15000,
  stallTimeoutMs: 45000,
  connectTimeoutMs: 20000,
};

export class LitterboxController
  extends BaseESPHomeController
  implements CatWeightHolder
{
  private readonly visits: LitterboxVisitTracker;
  /** When the app pressed Reset Clean, until the box has acted on it. */
  private resetAskedAtMs: number | null = null;
  private readonly onMqttMessage = (event: MqttMessageEvent) =>
    this.handleMqttMessage(event);

  constructor(device: Device, deps: ProviderDeps) {
    super(device, deps, TUNING);
    this.visits = new LitterboxVisitTracker(this.deviceId, {
      db: deps.db,
      eventBus: deps.eventBus,
      logger: deps.logger,
      readCounters: () => {
        const litterRemainingKg = this.sensorNumber(SENSORS.LITTER_REMAINING);
        return {
          wasteWeightG: this.sensorNumber(SENSORS.WASTE_WEIGHT) ?? undefined,
          litterRemainingG:
            litterRemainingKg !== null ? litterRemainingKg * 1000 : undefined,
          visitsSinceScoop: this.sensorNumber(SENSORS.VISITS) ?? undefined,
        };
      },
    });
  }

  protected get deviceTypeName(): string {
    return 'litterbox';
  }

  async connect(): Promise<void> {
    // Any broker account may carry this device's record; the topic names
    // the node, so the controller filters rather than picking an account.
    // Off before on keeps a repeated connect() at one listener.
    this.deps.eventBus.unsubscribe('mqtt.message', this.onMqttMessage);
    this.deps.eventBus.subscribe('mqtt.message', this.onMqttMessage);
    await super.connect();
  }

  async disconnect(): Promise<void> {
    this.deps.eventBus.unsubscribe('mqtt.message', this.onMqttMessage);
    this.visits.dispose();
    await super.disconnect();
  }

  protected onConnected(): void {
    void this.persistNodeName();
  }

  protected onEntitiesReceived(): void {}

  protected buttonPressed(objectId: string): void {
    if (objectId === RESET_CLEAN) this.resetAskedAtMs = Date.now();
  }

  /** The box ignores the button while it moves, so only its zeros say it was a scoop. */
  private noticeReset(key: number): void {
    const askedAtMs = this.resetAskedAtMs;
    if (askedAtMs === null) return;
    if (Date.now() - askedAtMs > RESET_WITHIN_MS) {
      this.resetAskedAtMs = null;
      return;
    }
    const isCounter =
      key === this.getEntityKey(SENSORS.WASTE_WEIGHT) ||
      key === this.getEntityKey(SENSORS.VISITS);
    if (
      !isCounter ||
      this.sensorNumber(SENSORS.WASTE_WEIGHT) !== 0 ||
      this.sensorNumber(SENSORS.VISITS) !== 0
    ) {
      return;
    }
    this.resetAskedAtMs = null;
    this.visits.recordToldScoop(new Date(askedAtMs)).catch((error) => {
      console.error('[Litterbox] scoop told by hand not recorded', error);
    });
  }

  protected handleSensorUpdate(key: number, state: unknown): void {
    this.noticeReset(key);
    const activityKey = this.getEntityKey(SENSORS.ACTIVITY);
    if (activityKey !== null && key === activityKey) {
      const isActive = state === true || state === 1;
      console.log(`[Litterbox] Activity changed: ${isActive}`);
      this.visits.activityChanged(isActive);
    }

    if (this.visits.active) {
      const unfilteredWeightKey = this.getEntityKey(SENSORS.UNFILTERED_WEIGHT);
      if (unfilteredWeightKey !== null && key === unfilteredWeightKey) {
        if (typeof state === 'number') {
          this.visits.sample(state * 1000);
        }
      }
    }
  }

  private handleMqttMessage(event: MqttMessageEvent): void {
    const node = this.config.nodeName;
    if (!node || !isVisitRecordTopic(event.topic, node)) return;
    const decoded = decodeLitterboxVisitFrame(event.payload);
    if (!decoded.ok) {
      console.warn(
        `[Litterbox] ${event.topic}: visit record not usable (${decoded.reason})`,
      );
      return;
    }
    this.visits
      .ingestFrame(decoded.frame, event.payload)
      .then((outcome) => {
        console.log(`[Litterbox] ${event.topic}: ${outcome}`);
      })
      .catch((error) => {
        console.error(`[Litterbox] ${event.topic}: ingest failed`, error);
      });
  }

  /**
   * Written once, from what the device reports on connect. Patches the one
   * key inside the stored JSON so a concurrent config PATCH is never
   * reverted from a stale snapshot; does not bump updated_at because this
   * is a server-internal cache, not a user edit.
   */
  private async persistNodeName(): Promise<void> {
    const name = this.client.deviceInfo()?.name;
    if (!name || name === this.config.nodeName) return;
    try {
      await this.deps.db
        .updateTable('device')
        .set({
          config: sql`json_set(coalesce(config, '{}'), '$.nodeName', ${name})`,
        })
        .where('id', '=', this.deviceId)
        .execute();
      this.config.nodeName = name;
    } catch (error) {
      console.error(
        `Failed to persist node name for ${this.device.name}:`,
        error,
      );
    }
  }

  /**
   * The firmware has a visit count for each cat, listed in the order
   * `set_cat_weight` numbers them.
   */
  heldCatWeights(): HeldCatWeight[] | 'busy' {
    // Older firmware judges a visit by the weights it holds when it ends.
    if (this.sensorBoolean(SENSORS.ACTIVITY)) return 'busy';
    const entities = [...this.entityDefinitions.values()];
    return entities
      .filter(({ name }) => name.endsWith(DAILY_VISITS))
      .map((visits, index) => {
        const name = visits.name.slice(0, -DAILY_VISITS.length);
        const weight = entities.find(
          (entity) => entity.name === `${name} Weight`,
        );
        const kg = weight && this.sensorValues.get(weight.key);
        const isSet = typeof kg === 'number' && Number.isFinite(kg) && kg > 0;
        return { slot: index + 1, name, grams: isSet ? kg * 1000 : null };
      });
  }

  getSignals(): DeviceSignal[] {
    return [
      ...(this.sensorBoolean(SENSORS.SCALE_PROBLEM)
        ? [scaleFaultSignal([])]
        : []),
      ...(this.sensorBoolean(SENSORS.BASE_STABILITY)
        ? [baseUnstableSignal()]
        : []),
      ...boxLevelSignals({
        wasteG: this.sensorNumber(SENSORS.WASTE_WEIGHT),
        wasteThresholdG: this.config.wasteThresholdG,
        litterRemainingKg: this.sensorNumber(SENSORS.LITTER_REMAINING),
        litterFullKg:
          capacity(this.sensorNumber(SENSORS.LITTER_FULL)) ??
          capacity(this.config.litterFullKg),
        litterLevelPercent: this.sensorNumber(SENSORS.LITTER_LEVEL),
        // Whichever shape this firmware states the schedule in.
        deepClean: readSchedule(
          DEEP_CLEAN_BINDINGS,
          this.scheduleReader(),
          Date.now(),
        ),
        visitsSinceClean: this.sensorNumber(SENSORS.VISITS),
      }),
      ...this.diagnosticSignals(),
    ];
  }
}

/** `<prefix>/<node>/visit/last`, whatever the account's prefix is. */
export function isVisitRecordTopic(topic: string, node: string): boolean {
  return topic.endsWith(`/${node}/${VISIT_RECORD_TOPIC}`);
}
