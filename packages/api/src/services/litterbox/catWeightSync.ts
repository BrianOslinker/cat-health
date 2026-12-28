import { subDays } from 'date-fns';
import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';
import type { DeviceControl } from '../devices/control/DeviceControl.ts';
import type {
  BoxCheckInEvent,
  DeviceEvent,
  EventBus,
} from '../devices/EventBus.ts';
import {
  isBoxOrdersCapable,
  isCatWeightHolder,
  type DeviceIntegrationContext,
  type HeldCatWeight,
} from '../devices/types.ts';
import { attributionCandidatesAt } from '../events/petPresence.ts';
import { median } from '../pets/weighedDays.ts';
import { lastWeightOrders } from './boxOrders.ts';
import { SET_CAT_WEIGHT_ACTION, weightSetByHandAt } from './handSetWeights.ts';

/** The middle of this many visits, so one odd reading reaches no other box. */
const VISITS = 3;
/** Older visits say too little of what the cat weighs now. */
const RECENT_DAYS = 7;
/** Boxes read about 1 % apart, and match a cat within 10 %. */
const TOLERANCE = 0.03;
/** What the boxes take for a cat. */
const MIN_G = 1_000;
const MAX_G = 20_000;
/** Time for a visit to be stored and named, and for the box to go back to sleep. */
const SETTLE_MS = 60_000;
/** A box with a cat in it, kept awake or out of reach is asked again this much later. */
const RETRY_MS = 5 * 60_000;

/** What a cat weighs by its last visits to any box. */
export interface TrustedWeight {
  grams: number;
  /** When the newest of those visits was. */
  at: Date;
}

/** Each cat's weight by its last visits, for cats with enough recent ones. */
export async function trustedWeights(
  db: Kysely<Database>,
  now: Date,
): Promise<Map<string, TrustedWeight>> {
  const pets = await db.selectFrom('pet').select(['id', 'name']).execute();
  const present = await attributionCandidatesAt(
    db,
    pets.map((pet) => pet.id),
    now,
  );
  const here = pets.filter((pet) => present.has(pet.id));
  const weights = new Map<string, TrustedWeight>();
  for (const pet of here) {
    const name = nameKey(pet.name);
    // A box knows its cats by name alone.
    if (here.filter((other) => nameKey(other.name) === name).length > 1) {
      continue;
    }
    const rows = await db
      .selectFrom('event')
      .select(['timestamp', 'data'])
      .where('pet_id', '=', pet.id)
      .where('type', '=', 'weight_measurement')
      .where('parent_event_id', 'is not', null)
      .where('timestamp', '<=', now)
      .where('timestamp', '>=', subDays(now, RECENT_DAYS))
      .orderBy('timestamp', 'desc')
      .orderBy('id', 'desc')
      .limit(VISITS)
      .execute();
    const grams = rows.flatMap(({ data }) => {
      const stored = parseStoredEventData(data);
      return stored?.type === 'weight_measurement' ? [stored.weight] : [];
    });
    const [newest] = rows;
    if (!newest || grams.length < VISITS) continue;
    weights.set(name, { grams: median(grams), at: newest.timestamp });
  }
  return weights;
}

/** The slots whose weight is too far from what the cat's visits say. */
export function weightsToSend(
  held: readonly HeldCatWeight[],
  trusted: ReadonlyMap<string, TrustedWeight>,
): { slot: number; grams: number; at: Date }[] {
  return held.flatMap(({ slot, name, grams }) => {
    const weight = trusted.get(nameKey(name));
    if (!weight || weight.grams < MIN_G || weight.grams > MAX_G) return [];
    const isClose =
      grams !== null &&
      Math.abs(grams - weight.grams) <= TOLERANCE * weight.grams;
    return isClose ? [] : [{ slot, grams: weight.grams, at: weight.at }];
  });
}

const nameKey = (name: string) => name.trim().toLowerCase();

/**
 * Keeps the weight each litter box knows a cat by in step with the cat's visits
 * to all of them. A box follows the visits it sees itself, so this only matters
 * once a cat has kept to another box while its weight changed.
 */
export class CatWeightSync {
  private readonly deps: {
    db: Kysely<Database>;
    eventBus: EventBus;
    control: DeviceControl;
    context: Pick<DeviceIntegrationContext, 'resolveLiveController'>;
    logger: Pick<Console, 'log' | 'warn'>;
  };
  private readonly timers = new Map<number, NodeJS.Timeout>();
  private readonly onDeviceEvent = (event: DeviceEvent) => {
    if (event.type === 'litterbox_use') void this.scheduleAll();
  };
  private readonly onCheckIn = ({ deviceId }: BoxCheckInEvent) =>
    this.schedule(deviceId, SETTLE_MS);

  constructor(deps: CatWeightSync['deps']) {
    this.deps = deps;
  }

  start(): void {
    this.deps.eventBus.subscribe('device.event', this.onDeviceEvent);
    this.deps.eventBus.subscribe('box.checkin', this.onCheckIn);
  }

  stop(): void {
    this.deps.eventBus.unsubscribe('device.event', this.onDeviceEvent);
    this.deps.eventBus.unsubscribe('box.checkin', this.onCheckIn);
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  private async scheduleAll(): Promise<void> {
    try {
      const boxes = await this.deps.db
        .selectFrom('device')
        .select('id')
        .where('type', '=', 'litterbox')
        .execute();
      for (const { id } of boxes) this.schedule(id, SETTLE_MS);
    } catch (error) {
      this.deps.logger.warn('[Cat weights] boxes not listed', error);
    }
  }

  private schedule(deviceId: number, waitMs: number): void {
    clearTimeout(this.timers.get(deviceId));
    const timer = setTimeout(() => {
      this.timers.delete(deviceId);
      void this.sync(deviceId)
        .then((outcome) => {
          if (outcome === 'later') this.schedule(deviceId, RETRY_MS);
        })
        .catch((error: unknown) =>
          this.deps.logger.warn(`[Cat weights] box ${deviceId}`, error),
        );
    }, waitMs);
    timer.unref();
    this.timers.set(deviceId, timer);
  }

  /** Compares one box now, and sends it what is too far off. */
  async sync(deviceId: number): Promise<'later' | 'done'> {
    const { db, context, control, logger } = this.deps;
    const resolved = await context.resolveLiveController(deviceId);
    if (!resolved.ok || !isCatWeightHolder(resolved.controller)) return 'done';
    // `RosterSync` keeps a box linked to pets. Two writers would undo each other.
    const link = await db
      .selectFrom('device_pet_link')
      .select('device_id')
      .where('device_id', '=', deviceId)
      .executeTakeFirst();
    if (link) return 'done';
    const { controller } = resolved;
    const trusted = await trustedWeights(db, new Date());
    // Read last, so a cat that has just stepped in is seen.
    const held = controller.heldCatWeights();
    if (held === 'busy') return 'later';
    let wanted = weightsToSend(held, trusted);
    const setByHandAt = new Map(
      await Promise.all(
        wanted.map(
          async ({ slot }) =>
            [slot, await weightSetByHandAt(db, deviceId, slot)] as const,
        ),
      ),
    );
    // A weight set by hand stands until the cat's next visit.
    wanted = wanted.filter(
      ({ slot, at }) => at.getTime() > (setByHandAt.get(slot) ?? 0),
    );
    if (wanted.length === 0) return 'done';

    if (isBoxOrdersCapable(controller)) {
      // An order already waiting stands, whoever gave it. One that was dealt
      // with stands until the cat has been weighed since.
      const orders = await lastWeightOrders(db, deviceId);
      wanted = wanted.filter(({ slot, at }) => {
        const order = orders.get(slot);
        return !order || (!order.isWaiting && at.getTime() > order.askedAtMs);
      });
      if (wanted.length === 0) return 'done';
      await controller.changeBoxSettings(
        Object.fromEntries(
          wanted.map(({ slot, grams }) => [
            `cat${slot}_kg`,
            Math.round(grams / 10) / 100,
          ]),
        ),
      );
    } else {
      for (const { slot, grams } of wanted) {
        const result = await control.runAction(
          deviceId,
          SET_CAT_WEIGHT_ACTION,
          { cat: slot, weight: grams / 1000 },
        );
        const failure = result.ok
          ? result.value.status === 'failed' && result.value.reason
          : result.reason;
        if (failure === 'offline') return 'later';
        if (failure) {
          logger.warn(
            `[Cat weights] box ${deviceId} did not take cat ${slot}`,
            result,
          );
          return 'done';
        }
      }
    }
    const sent = wanted.map(({ slot, grams }) => `cat ${slot}: ${grams} g`);
    logger.log(`[Cat weights] box ${deviceId}: ${sent.join(', ')}`);
    return 'done';
  }
}
