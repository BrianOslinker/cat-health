import { isDeepStrictEqual } from 'node:util';
import { sql, type Kysely } from 'kysely';
import {
  decodeLitterboxRawData,
  deriveLitterboxSampleRateHz,
  encodeLitterboxRawData,
  LITTERBOX_RAW_DATA_VERSION_3,
  parseLitterboxUseEliminationType,
  type DecodedLitterboxVisitFrame,
  type LitterboxDeviceVerdict,
  type LitterboxRawDataV2Context,
  type LitterboxVisitBox,
} from 'shared';

import type { Database } from '../../database/index.ts';
import type {
  EventData,
  EventProviderData,
  LitterboxUseEventData,
} from '../../domain/events.ts';
import type { EventBus } from '../devices/EventBus.ts';
import {
  isStraining,
  visitDataFrom,
} from '../devices/providers/esphome/analyzeLitterboxUse.ts';
import { referenceWeights } from '../pets/referenceWeights.ts';
import { persistedLitterboxSegments } from '../devices/providers/esphome/persistedLitterboxSegments.ts';
import {
  periodEliminationType,
  type StatePeriod,
} from '../devices/providers/esphome/StateAnalyzer.ts';
import { recordDeviceEvent } from '../events/recordDeviceEvent.ts';
import { recordVerdict, type VerdictInput } from '../verdicts/eventVerdicts.ts';
import { resolveAttribution } from '../verdicts/resolveVerdicts.ts';
import { getDepositsSinceScoop } from './depositsSinceScoop.ts';
import { getCatCandidates, getLitterboxRules } from './litterboxRules.ts';
import { recordVisitWeight } from './recordVisitWeight.ts';
import { rescoreVisit } from './reidentifyLitterboxVisits.ts';
import { belowCatWeight } from './scaleMovement.ts';
import { scoreTrace } from './scoreTrace.ts';
import {
  catStillInside,
  MAINTENANCE_KINDS,
  shouldJudge,
  storedWasteG,
} from './visitEligibility.ts';

/** A visit shorter than this is noise on the native path. */
const MIN_SESSION_MS = 10_000;
/** A native session that ends this far below zero was a scoop, not a cat. */
const MAINTENANCE_THRESHOLD_G = -20;
/**
 * How long a finished native session waits for the device's own record
 * before it is scored from the samples the native API delivered. The
 * device journals the record and ships it as soon as the broker takes it,
 * so a wait this long only ever runs out when MQTT is down.
 */
const DEFAULT_FRAME_WAIT_MS = 20_000;
/**
 * Device and server clocks both come from NTP, and a native session opens
 * on the same activity edge the device opens its event on; this covers
 * network latency and a second of clock skew when matching the two.
 */
const CLOCK_SLACK_MS = 30_000;
/** A visit that ended longer ago says nothing of how the box stands now. */
const JUST_ENDED_MS = 5 * 60_000;
/** A continued record patches the visit it continues if it is this recent. */
const CONTINUATION_WINDOW_MS = 30 * 60_000;
/** How many stored records back the start of an undated long sit is sought. */
const CONTINUATION_CHAIN_LIMIT = 20;

/** The box's own counters as they stand now, read when a visit has just ended. */
export interface LitterboxLiveCounters {
  wasteWeightG?: number;
  litterRemainingG?: number;
  visitsSinceScoop?: number;
}

export interface LitterboxVisitTrackerDeps {
  db: Kysely<Database>;
  eventBus: EventBus;
  logger: Console;
  readCounters: () => LitterboxLiveCounters;
}

export interface LitterboxVisitTrackerOptions {
  frameWaitMs?: number;
}

interface NativeSession {
  startTime: Date;
  endTime?: Date;
  weightsG: number[];
  sampleAtMs: number[];
  /** A device record covering this session arrived; no native scoring. */
  servedByFrame: boolean;
}

export type FrameOutcome =
  | 'recorded_visit'
  | 'recorded_maintenance'
  | 'recorded_activity'
  | 'attached_to_existing'
  | 'patched_continued'
  | 'duplicate'
  | 'unusable';

/**
 * Turns what a litterbox reports into visit and maintenance events.
 *
 * Two sources feed it. The native API delivers an activity edge and the raw
 * weight stream, which is the fallback. The device's own visit record (the
 * `LBV1` frame it publishes over MQTT) is preferred: it carries every
 * sample the device's analyzer consumed, at the device's cadence, plus the
 * verdict it reached. A native session therefore waits a little for the
 * frame before scoring itself, and a frame that turns up after the native
 * scoring attaches itself to that event instead of making a second one.
 * The server's `analyzeVisit` scores every visit either way, by the rules saved
 * at that moment; the device's verdict is kept beside it as `device_verdict`
 * until the two agree. A record that is no visit to judge is kept unscored.
 */
export class LitterboxVisitTracker {
  private session: NativeSession | null = null;
  private pending: { session: NativeSession; timer: NodeJS.Timeout } | null =
    null;
  /**
   * Writes run one at a time: a record arriving while the native scoring
   * it should have pre-empted is mid-insert must find that event, not
   * race it into a second one.
   */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly frameWaitMs: number;
  private readonly deviceId: number;
  private readonly deps: LitterboxVisitTrackerDeps;

  constructor(
    deviceId: number,
    deps: LitterboxVisitTrackerDeps,
    options: LitterboxVisitTrackerOptions = {},
  ) {
    this.deviceId = deviceId;
    this.deps = deps;
    this.frameWaitMs = options.frameWaitMs ?? DEFAULT_FRAME_WAIT_MS;
  }

  get active(): boolean {
    return this.session !== null;
  }

  activityChanged(active: boolean, at: Date = new Date()): void {
    if (active && !this.session) {
      this.deps.logger.log(`[Litterbox ${this.deviceId}] session start`);
      this.deps.eventBus.publish('device.activity.start', {
        deviceId: this.deviceId,
        timestamp: at,
      });
      this.session = {
        startTime: at,
        weightsG: [],
        sampleAtMs: [],
        servedByFrame: false,
      };
    } else if (!active && this.session) {
      const session = this.session;
      this.session = null;
      session.endTime = at;
      this.deps.eventBus.publish('device.activity.end', {
        deviceId: this.deviceId,
        timestamp: at,
      });
      if (session.servedByFrame) return;
      this.cancelPending();
      this.pending = {
        session,
        timer: setTimeout(() => {
          this.pending = null;
          void this.serialized(() => this.recordNativeSession(session));
        }, this.frameWaitMs),
      };
    }
  }

  sample(weightG: number, at: Date = new Date()): void {
    if (!this.session) return;
    this.session.weightsG.push(weightG);
    this.session.sampleAtMs.push(at.getTime());
  }

  /** A scoop the box did not notice, which its owner told it of. */
  recordToldScoop(at: Date): Promise<number> {
    return this.serialized(() =>
      recordDeviceEvent(this.deps, {
        deviceId: this.deviceId,
        timestamp: at,
        caused_by: 'human',
        data: { type: 'litterbox_maintenance', maintenance_type: 'scoop' },
      }),
    );
  }

  dispose(): void {
    this.cancelPending();
    this.session = null;
  }

  private cancelPending(): void {
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending = null;
    }
  }

  /**
   * Whether a device record covers a native session. When the device clock
   * is valid its window is compared to the session's; otherwise the record
   * is taken to be the one for whichever session is open or waiting, since
   * the device ships in order and the wait is short.
   */
  private frameCovers(
    frame: DecodedLitterboxVisitFrame,
    session: NativeSession,
  ): boolean {
    const { trailer } = frame;
    if (!trailer.clock_valid) return true;
    const frameStart = frameStartMs(trailer);
    const frameEnd = trailer.ended * 1000;
    const sessionStart = session.startTime.getTime();
    const sessionEnd = session.endTime?.getTime() ?? Date.now();
    return (
      frameStart <= sessionEnd + CLOCK_SLACK_MS &&
      frameEnd >= sessionStart - CLOCK_SLACK_MS
    );
  }

  private serialized<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => {});
    return run;
  }

  ingestFrame(
    frame: DecodedLitterboxVisitFrame,
    frameBytes: Uint8Array,
    receivedAt: Date = new Date(),
  ): Promise<FrameOutcome> {
    if (this.session && this.frameCovers(frame, this.session)) {
      this.session.servedByFrame = true;
    }
    if (this.pending && this.frameCovers(frame, this.pending.session)) {
      this.cancelPending();
    }
    return this.serialized(() =>
      this.storeFrame(frame, frameBytes, receivedAt),
    );
  }

  private async storeFrame(
    frame: DecodedLitterboxVisitFrame,
    frameBytes: Uint8Array,
    receivedAt: Date,
  ): Promise<FrameOutcome> {
    const { trailer } = frame;
    const startTime = trailer.clock_valid
      ? new Date(frameStartMs(trailer))
      : new Date(receivedAt.getTime() - trailer.duration * 1000);
    const log = (message: string) =>
      this.deps.logger.log(
        `[Litterbox ${this.deviceId}] record ${trailer.id}: ${message}`,
      );

    if (frame.weights.length === 0) {
      log('no samples');
      return 'unusable';
    }

    // Without a clock a record has no id and its time is its arrival, so only
    // its content tells a redelivery from the next visit.
    const undated = !trailer.clock_valid;
    if (undated) {
      const recorded = await this.findSameRecord(frame, frameBytes);
      if (recorded) {
        log(`already recorded as event ${recorded.id}`);
        return 'duplicate';
      }
    }

    const existing = await this.findEventNear(startTime, trailer);
    const rawData = async (saved: LitterboxRawDataV2Context = {}) =>
      Buffer.from(
        encodeLitterboxRawData({
          version: 3,
          startTimeMs: startTime.getTime(),
          context: {
            ...(await this.getContextData(startTime, justEnded(trailer))),
            ...saved,
          },
          frame: frameBytes,
        }),
      );
    const keepUnscored = () =>
      this.recordUnscored(frame, startTime, existing, rawData, log);

    if (trailer.continued) {
      const patched = await this.patchContinuedVisit(
        frame,
        startTime,
        existing !== undefined && holdsRecord(existing),
        log,
      );
      const kept = await keepUnscored();
      return patched ? 'patched_continued' : kept;
    }

    const maintenanceType = MAINTENANCE_KINDS[trailer.box.kind];
    if (maintenanceType) {
      if (existing) {
        log(`${trailer.box.kind} already recorded as event ${existing.id}`);
        return 'duplicate';
      }
      await recordDeviceEvent(this.deps, {
        deviceId: this.deviceId,
        timestamp: startTime,
        data: {
          type: 'litterbox_maintenance',
          maintenance_type: maintenanceType,
          ...timeCertainty(trailer),
          ...(maintenanceType === 'litter_addition'
            ? { litter_amount: Math.round(trailer.box.added) }
            : {}),
        },
        raw_data: await rawData(),
        provider_data: providerDataOf(frame),
      });
      log(`recorded ${maintenanceType}`);
      return 'recorded_maintenance';
    }

    const decoded = {
      version: LITTERBOX_RAW_DATA_VERSION_3,
      startTime,
      context: {},
      weights: frame.weights,
      deviceVisit: frame,
    };
    // A record that is no visit to judge is kept unscored, unless a native
    // session was scored before it arrived: that verdict stands, and takes what
    // the device made of the record, and its samples when it holds them all.
    const lateForScoredSession =
      frame.trailer.visit !== null &&
      existing?.data.type === 'litterbox_use' &&
      !existing.data.device_verdict &&
      existing.raw_data?.[0] === 2;
    if (!shouldJudge(decoded) && !lateForScoredSession) return keepUnscored();

    const deviceVerdict = deviceVerdictOf(frame);
    if (existing) {
      if (existing.data.type !== 'litterbox_use') {
        log(`window already holds ${existing.data.type} ${existing.id}`);
        return 'duplicate';
      }
      if (existing.data.device_verdict) {
        log(`already recorded as event ${existing.id}`);
        return 'duplicate';
      }
      // A refused record that lost samples must not replace a complete trace.
      const incomplete =
        !shouldJudge(decoded) && trailer.stored < trailer.samples;
      await this.deps.db
        .updateTable('event')
        .set({
          data: { ...existing.data, device_verdict: deviceVerdict },
          provider_data: providerDataOf(frame),
          ...(incomplete
            ? {}
            : { raw_data: await rawData(savedFigures(existing.raw_data)) }),
        })
        .where('id', '=', existing.id)
        .execute();
      await recordVerdict(
        this.deps.db,
        existing.id,
        storedDeviceVerdict(deviceVerdict),
      );
      log(`attached to natively scored event ${existing.id}`);
      return 'attached_to_existing';
    }

    const catInside = catStillInside(frame);
    const sampleRateHz = deriveLitterboxSampleRateHz(frame);

    await this.recordVisit({
      startTime,
      durationS: trailer.duration,
      weightsG: frame.weights,
      box: trailer.box,
      wastePending: catInside,
      timeCertainty: timeCertainty(trailer),
      sampleRateHz,
      rawData: await rawData(),
      providerData: providerDataOf(frame),
      deviceVerdict,
    });
    log(
      `recorded visit${catInside ? ' (cat still inside, waste pending)' : ''}`,
    );
    return 'recorded_visit';
  }

  /**
   * Keeps a record that no visit or maintenance verdict claims, unscored and
   * unattributed, so its samples are there to relabel or re-run later. The
   * device scores no visit under 10 s (`long_enough`), so a brush, a paw or a
   * box being set back arrives this way, as do the tail of a long sit and a
   * trace the device could not trust (see `shouldJudge`).
   */
  private async recordUnscored(
    frame: DecodedLitterboxVisitFrame,
    startTime: Date,
    existing: { id: number } | undefined,
    rawData: () => Promise<Buffer>,
    log: (message: string) => void,
  ): Promise<'recorded_activity' | 'duplicate'> {
    if (existing) {
      log(`already recorded as event ${existing.id}`);
      return 'duplicate';
    }
    const sampleRateHz = deriveLitterboxSampleRateHz(frame);
    const catWeights = await referenceWeights(this.deps.db, startTime);
    await recordDeviceEvent(this.deps, {
      deviceId: this.deviceId,
      timestamp: startTime,
      data: {
        type: 'litterbox_use',
        elimination_type: 'no_elimination',
        elimination_weight: wasteLeftG(frame) ?? 0,
        duration: frame.trailer.duration,
        sample_rate_hz: sampleRateHz,
        segments: null,
        ...belowCatWeight(
          {
            weightsG: frame.weights,
            sampleRateHz,
            catWeightsG: [...catWeights.values()],
          },
          frame.trailer,
        ),
        ...timeCertainty(frame.trailer),
      },
      raw_data: await rawData(),
      provider_data: providerDataOf(frame),
    });
    log(`recorded unscored activity (${frame.trailer.box.kind})`);
    return 'recorded_activity';
  }

  /**
   * The device does not move its tare while a cat sits through its timeout,
   * so the continuing record's final weight is the waste of the whole
   * visit; it replaces the placeholder on the visit it continues, which is
   * then judged again. A record delivered again leaves a visit that a person
   * has checked since.
   */
  private async patchContinuedVisit(
    frame: DecodedLitterboxVisitFrame,
    startTime: Date,
    isRedelivery: boolean,
    log: (message: string) => void,
  ): Promise<boolean> {
    const eliminationWeight = wasteLeftG(frame);
    if (eliminationWeight === null) {
      log('the cat is still inside, waste pending');
      return false;
    }
    const previous = frame.trailer.clock_valid
      ? await this.findVisitBefore(startTime, log)
      : await this.findVisitAwaitingWaste(log);
    if (previous?.data.type !== 'litterbox_use') return false;
    if (isRedelivery && previous.human_reviewed) return false;
    const data: LitterboxUseEventData = {
      ...previous.data,
      elimination_weight: eliminationWeight,
    };
    const rules = await getLitterboxRules(this.deps.db, this.deviceId);
    await this.deps.db.transaction().execute(async (trx) => {
      const row = await trx
        .updateTable('event')
        .set({ data: mergeStrainingInto(data) })
        .where('id', '=', previous.id)
        .returningAll()
        .executeTakeFirst();
      // Judged by length, a visit with nothing left is no elimination.
      if (row && !row.human_reviewed) await rescoreVisit(trx, row, rules);
    });
    log(`waste ${eliminationWeight} g patched onto event ${previous.id}`);
    return true;
  }

  /** The visit a dated record continues: the latest one shortly before it. */
  private async findVisitBefore(
    startTime: Date,
    log: (message: string) => void,
  ) {
    const previous = await this.deps.db
      .selectFrom('event')
      .select(['id', 'data', 'timestamp', 'human_reviewed'])
      .where('device_id', '=', this.deviceId)
      .where('type', '=', 'litterbox_use')
      .where(sql<boolean>`json_extract(data, '$.device_verdict') is not null`)
      .where(
        'timestamp',
        '>=',
        new Date(startTime.getTime() - CONTINUATION_WINDOW_MS),
      )
      .where('timestamp', '<=', startTime)
      .orderBy('timestamp', 'desc')
      .executeTakeFirst();
    if (!previous) {
      log('continues a visit that was never recorded');
      return undefined;
    }
    if (await this.hasUnscoredFirstHalf(previous.timestamp, startTime)) {
      log('continues a record that was kept unscored');
      return undefined;
    }
    return previous;
  }

  /**
   * The visit an undated record continues. Its time says nothing about order,
   * so this goes back through the box's records as they were stored (ids rise
   * with each insert), past the earlier parts of the same sit, to the record
   * that started it. Each of those ended with the cat still inside.
   */
  private async findVisitAwaitingWaste(log: (message: string) => void) {
    const records = await this.deps.db
      .selectFrom('event')
      .select(['id', 'data', 'raw_data', 'human_reviewed'])
      .where('device_id', '=', this.deviceId)
      .where('parent_event_id', 'is', null)
      .where(
        sql<boolean>`(substr(raw_data, 1, 1) = x'03'
          or json_extract(data, '$.device_verdict') is not null)`,
      )
      .orderBy('id', 'desc')
      .limit(CONTINUATION_CHAIN_LIMIT)
      .execute();
    for (const record of records) {
      // A record that left only its verdict cannot show how it ended.
      const frame = record.raw_data
        ? decodeLitterboxRawData(record.raw_data)?.deviceVisit
        : undefined;
      if (!frame || !catStillInside(frame)) break;
      if (frame.trailer.continued) continue;
      if (record.data.type !== 'litterbox_use') break;
      if (!record.data.device_verdict) break;
      return record;
    }
    log('continues no visit that is waiting for its waste');
    return undefined;
  }

  /**
   * Whether a record kept unscored between two moments could be the first half
   * of a long sit. Other continued records are later parts of one.
   */
  private async hasUnscoredFirstHalf(
    after: Date,
    before: Date,
  ): Promise<boolean> {
    const between = await this.deps.db
      .selectFrom('event')
      .select(['data', 'raw_data'])
      .where('device_id', '=', this.deviceId)
      .where('type', '=', 'litterbox_use')
      .where('parent_event_id', 'is', null)
      .where('timestamp', '>', after)
      .where('timestamp', '<', before)
      .execute();
    return between.some(({ data, raw_data }) => {
      if (data.type !== 'litterbox_use' || data.device_verdict) return false;
      if (raw_data?.[0] !== 3) return false;
      const trailer = decodeLitterboxRawData(raw_data)?.deviceVisit?.trailer;
      return trailer !== undefined && !trailer.continued;
    });
  }

  /**
   * The event already made from this very record, whenever it arrived: one
   * that stores the same bytes, or one that took only its verdict because the
   * record had lost samples.
   */
  private async findSameRecord(
    frame: DecodedLitterboxVisitFrame,
    frameBytes: Uint8Array,
  ) {
    const bytes = Buffer.from(frameBytes);
    const candidates = await this.deps.db
      .selectFrom('event')
      .select(['id', 'data', 'raw_data'])
      .where('device_id', '=', this.deviceId)
      .where('parent_event_id', 'is', null)
      .where(
        sql<boolean>`((substr(raw_data, 1, 1) = x'03' and substr(raw_data, ${-bytes.length}) = ${bytes})
          or (substr(raw_data, 1, 1) = x'02' and json_extract(data, '$.device_verdict.visit_id') = ${frame.trailer.id}))`,
      )
      .execute();
    // The stored verdict has been through JSON, which drops undefined keys.
    const verdict: unknown = JSON.parse(JSON.stringify(deviceVerdictOf(frame)));
    return candidates.find(
      ({ data, raw_data }) =>
        raw_data?.[0] === 3 ||
        (data.type === 'litterbox_use' &&
          isDeepStrictEqual(data.device_verdict, verdict)),
    );
  }

  /**
   * The closest event to `at` in the slack window that could be this record's:
   * visits can be seconds apart, so one that already holds a different record
   * is another visit. A record without a clock was matched against stored
   * records by content, so only an event holding none is left for it.
   */
  private async findEventNear(
    at: Date,
    { id: recordId, clock_valid }: DecodedLitterboxVisitFrame['trailer'],
  ) {
    const inWindow = await this.deps.db
      .selectFrom('event')
      .select(['id', 'data', 'timestamp', 'raw_data'])
      .where('device_id', '=', this.deviceId)
      .where('type', 'in', ['litterbox_use', 'litterbox_maintenance'])
      .where('timestamp', '>=', new Date(at.getTime() - CLOCK_SLACK_MS))
      .where('timestamp', '<=', new Date(at.getTime() + CLOCK_SLACK_MS))
      .execute();
    const candidates = inWindow.filter(
      (event) =>
        !isTold(event) &&
        (clock_valid
          ? !holdsOtherRecord(event, recordId)
          : !holdsRecord(event)),
    );
    const distance = (event: { timestamp: Date }) =>
      Math.abs(event.timestamp.getTime() - at.getTime());
    return candidates.reduce<(typeof candidates)[number] | undefined>(
      (best, event) =>
        best === undefined || distance(event) < distance(best) ? event : best,
      undefined,
    );
  }

  private async recordNativeSession(session: NativeSession): Promise<void> {
    try {
      if (!session.endTime) return;
      const durationMs =
        session.endTime.getTime() - session.startTime.getTime();
      const count = session.weightsG.length;
      this.deps.logger.log(
        `[Litterbox ${this.deviceId}] scoring native session: ${durationMs} ms, ${count} samples`,
      );
      if (durationMs < MIN_SESSION_MS) {
        this.deps.logger.log(
          `[Litterbox ${this.deviceId}] ignoring short session (${durationMs} ms)`,
        );
        return;
      }
      if (count === 0) {
        this.deps.logger.log(
          `[Litterbox ${this.deviceId}] no samples collected during session`,
        );
        return;
      }

      const eliminationWeightG = session.weightsG[count - 1];
      const startTimeMs = session.startTime.getTime();
      const sampleOffsetsMs = session.sampleAtMs.map((t) => t - startTimeMs);
      const context = await this.getContextData(session.startTime, true);
      const rawData = Buffer.from(
        encodeLitterboxRawData({
          version: 2,
          startTimeMs,
          context,
          weights: session.weightsG,
          sampleOffsetsMs,
        }),
      );
      const sampleRateHz = deriveLitterboxSampleRateHz({
        weights: session.weightsG,
        sampleOffsetsMs,
      });

      if (eliminationWeightG < MAINTENANCE_THRESHOLD_G) {
        await recordDeviceEvent(this.deps, {
          deviceId: this.deviceId,
          timestamp: session.startTime,
          data: { type: 'litterbox_maintenance', maintenance_type: 'scoop' },
          raw_data: rawData,
        });
        this.deps.logger.log(
          `[Litterbox ${this.deviceId}] recorded scoop (${eliminationWeightG} g)`,
        );
        return;
      }

      await this.recordVisit({
        startTime: session.startTime,
        durationS: Math.round(durationMs / 1000),
        weightsG: session.weightsG,
        sampleRateHz,
        rawData,
      });
    } catch (error) {
      this.deps.logger.error(
        `[Litterbox ${this.deviceId}] error scoring session:`,
        error,
      );
    }
  }

  private async recordVisit(visit: {
    startTime: Date;
    durationS: number;
    weightsG: number[];
    /** The device record's box verdict; a native session has none. */
    box?: LitterboxVisitBox;
    /** The cat was still on the scale when the device closed its record. */
    wastePending?: boolean;
    /** How far a device record's time can be trusted. */
    timeCertainty?: TimeCertainty;
    sampleRateHz: number;
    rawData: Buffer;
    providerData?: EventProviderData<'litterbox_use'>;
    deviceVerdict?: LitterboxDeviceVerdict;
  }): Promise<number> {
    const rules = await getLitterboxRules(this.deps.db, this.deviceId);
    const cats = await getCatCandidates(this.deps.db, visit.startTime, rules);
    const { analysis, candidates, verdict } = scoreTrace({
      weightsG: visit.weightsG,
      sampleRateHz: visit.sampleRateHz,
      cats,
      box: rules.box,
    });
    const { pet_id: petId, attributed_by } = resolveAttribution([verdict]);
    this.deps.logger.log(
      `[Litterbox ${this.deviceId}] pet ${petId ?? 'unknown'} (fits ${JSON.stringify(candidates)}), ${analysis.eliminationType}`,
    );

    const data = visitDataFrom(
      {
        type: 'litterbox_use',
        elimination_type: 'unknown',
        elimination_weight: visit.wastePending
          ? 0
          : storedWasteG({
              analysis,
              lastWeightG: visit.weightsG[visit.weightsG.length - 1],
              box: visit.box,
            }),
        duration: visit.durationS,
        ...(visit.deviceVerdict ? { device_verdict: visit.deviceVerdict } : {}),
        ...visit.timeCertainty,
        ...belowCatWeight({
          weightsG: visit.weightsG,
          sampleRateHz: visit.sampleRateHz,
          catWeightsG: cats.map(({ weightG }) => weightG),
        }),
      },
      analysis,
      visit.sampleRateHz,
    );

    const event = {
      deviceId: this.deviceId,
      timestamp: visit.startTime,
      pet_id: petId,
      attributed_by: attributed_by ?? undefined,
    };
    const { catWeightG } = analysis;
    return recordDeviceEvent(this.deps, {
      ...event,
      data,
      raw_data: visit.rawData,
      provider_data: visit.providerData,
      verdicts: [
        verdict,
        ...(visit.deviceVerdict
          ? [storedDeviceVerdict(visit.deviceVerdict)]
          : []),
      ],
      // A visit stored without its weight would never get it: delivered again,
      // the record is a duplicate.
      storeWith: async (trx, eventId) => {
        if (candidates.length > 0 && catWeightG !== null) {
          await recordVisitWeight(trx, event, eventId, catWeightG);
        }
      },
    });
  }

  /**
   * The box's counters, and the deposits and litter age as at the visit's
   * start, saved with it so later event edits don't change them.
   */
  private async getContextData(
    sessionStart: Date,
    hasJustEnded: boolean,
  ): Promise<LitterboxRawDataV2Context> {
    const counters = hasJustEnded ? this.deps.readCounters() : {};

    // The deep_clean_timer sensor is a countdown against an arbitrary,
    // user-adjustable preset; litter age comes from the event log instead.
    const lastDeepClean = await this.deps.db
      .selectFrom('event')
      .select(({ fn }) => [fn.max('timestamp').as('last_deep_clean_at')])
      .where('device_id', '=', this.deviceId)
      .where('timestamp', '<=', sessionStart)
      .where('type', '=', 'litterbox_maintenance')
      .where(sql`json_extract(data, '$.maintenance_type')`, 'in', [
        'deep_clean',
        'litter_change',
      ])
      .executeTakeFirst();

    const daysSinceDeepClean = lastDeepClean?.last_deep_clean_at
      ? Math.max(
          0,
          Math.floor(
            (sessionStart.getTime() -
              new Date(lastDeepClean.last_deep_clean_at).getTime()) /
              (24 * 60 * 60 * 1000),
          ),
        )
      : undefined;

    // Mirrors the device-card pip counter; an absent entry is that counter's
    // "no deposits", so it is recorded as 0.
    const deposits = (
      await getDepositsSinceScoop(this.deps.db, [this.deviceId], sessionStart)
    ).get(this.deviceId);
    const pips = deposits?.pips ?? [];
    const urinationsSinceScoop = pips.filter(
      (pip) => pip === 'urination',
    ).length;
    const defecationsSinceScoop = pips.filter(
      (pip) => pip === 'defecation',
    ).length;

    return {
      wasteWeight: counters.wasteWeightG,
      litterRemaining: counters.litterRemainingG,
      daysSinceDeepClean,
      visitsSinceScoop: counters.visitsSinceScoop,
      urinationsSinceScoop,
      defecationsSinceScoop,
    };
  }
}

/**
 * When a record's visit began, from its wall-clock end and length. The id is
 * only a name: firmware before the fix sent millis() since boot in it.
 */
function frameStartMs(trailer: DecodedLitterboxVisitFrame['trailer']): number {
  return (trailer.ended - trailer.duration) * 1000;
}

/** The scale and settings the box made a record with, to search without decoding it. */
function providerDataOf({
  trailer,
}: DecodedLitterboxVisitFrame): EventProviderData<'litterbox_maintenance'> {
  return {
    provider: 'esphome',
    firmware: trailer.fw,
    ...(trailer.calibration ? { calibration: trailer.calibration } : {}),
    settings: trailer.config,
  };
}

/** What the box said when a visit was scored, which nobody can ask it later. */
function savedFigures(rawData: Buffer | null): LitterboxRawDataV2Context {
  const saved = rawData && decodeLitterboxRawData(rawData);
  if (saved?.version !== 2) return {};
  const { wasteWeight, litterRemaining, visitsSinceScoop } = saved.context;
  return { wasteWeight, litterRemaining, visitsSinceScoop };
}

function justEnded({
  clock_valid,
  ended,
}: DecodedLitterboxVisitFrame['trailer']): boolean {
  return clock_valid && Date.now() - ended * 1000 <= JUST_ENDED_MS;
}

type TimeCertainty = Pick<LitterboxUseEventData, 'time_uncertain'>;

/** The mark for an event whose record came from a device with no clock. */
function timeCertainty({
  clock_valid,
}: DecodedLitterboxVisitFrame['trailer']): TimeCertainty {
  return clock_valid ? {} : { time_uncertain: true };
}

/** Maintenance without samples was told by hand: no record of the box's is it. */
function isTold({
  data,
  raw_data,
}: {
  data: EventData;
  raw_data: Buffer | null;
}): boolean {
  return data.type === 'litterbox_maintenance' && raw_data === null;
}

/** Whether an event holds a device record, its trace or only its verdict. */
function holdsRecord({
  data,
  raw_data,
}: {
  data: EventData;
  raw_data: Buffer | null;
}): boolean {
  return (
    raw_data?.[0] === 3 ||
    (data.type === 'litterbox_use' && data.device_verdict !== undefined)
  );
}

/**
 * Whether an event holds a device record, its trace or only its verdict, named
 * other than `recordId`.
 * Redelivery repeats a record's id and two visits never share one. A device
 * without a clock sends 0, which cannot tell its records apart, but does tell
 * them from any that has a name: a record keeps the id it was closed with.
 */
function holdsOtherRecord(
  { data, raw_data }: { data: EventData; raw_data: Buffer | null },
  recordId: number,
): boolean {
  if (recordId === 0) return false;
  const verdictId =
    data.type === 'litterbox_use' ? data.device_verdict?.visit_id : undefined;
  const storedId =
    verdictId ??
    (raw_data?.[0] === 3
      ? decodeLitterboxRawData(raw_data)?.deviceVisit?.trailer.id
      : undefined);
  return storedId !== undefined && storedId !== recordId;
}

/** What a record that is not judged left behind; null while a cat is inside. */
function wasteLeftG(frame: DecodedLitterboxVisitFrame): number | null {
  if (catStillInside(frame)) return null;
  return storedWasteG({
    analysis: { wasteG: null, preEntryG: 0 },
    lastWeightG: frame.weights[frame.weights.length - 1],
    box: frame.trailer.box,
  });
}

/** The device's periods carry a std dev; a negative one means not measured. */
function devicePeriods(frame: DecodedLitterboxVisitFrame): StatePeriod[] {
  const periods = frame.trailer.visit?.periods ?? [];
  return periods.map(([state, start, end, stdDev]) => ({
    state,
    start,
    end,
    ...(stdDev >= 0 ? { variance: stdDev } : {}),
  }));
}

/**
 * The device's periods, each labelled with its verdict when that was a pee or a
 * poop (it may have judged by duration), and otherwise by the wobble threshold
 * the record ran under.
 */
function deviceSegments(frame: DecodedLitterboxVisitFrame) {
  const { visit, config } = frame.trailer;
  const type = parseLitterboxUseEliminationType(visit?.type);
  return persistedLitterboxSegments(devicePeriods(frame), (period) =>
    type === 'urination' || type === 'defecation'
      ? type
      : periodEliminationType(period, config.sd_threshold),
  );
}

export function deviceVerdictOf(
  frame: DecodedLitterboxVisitFrame,
): LitterboxDeviceVerdict {
  const { trailer } = frame;
  const visit = trailer.visit;
  return {
    visit_id: trailer.id,
    elimination_type:
      parseLitterboxUseEliminationType(visit?.type) ?? 'unknown',
    cat_index: visit?.cat ?? -1,
    cat_weight: Math.round(visit?.cat_weight ?? 0),
    waste_weight: Math.round(visit?.waste_weight ?? 0),
    segments: deviceSegments(frame),
    firmware: `${trailer.fw.project} ${trailer.fw.version}`,
  };
}

/** The device's verdict as the verdict store holds it, beside the server's. */
function storedDeviceVerdict(verdict: LitterboxDeviceVerdict): VerdictInput {
  return {
    source: 'device',
    analyzer: verdict.firmware,
    result: {
      elimination_type: verdict.elimination_type,
      waste_weight_g: verdict.waste_weight,
      segments: verdict.segments,
      ...(verdict.cat_weight > 0 ? { cat_weight_g: verdict.cat_weight } : {}),
    },
  };
}

/** Straining is judged against the waste, so it follows a patched weight. */
function mergeStrainingInto(
  data: LitterboxUseEventData,
): LitterboxUseEventData {
  if (data.straining === undefined) return data;
  return {
    ...data,
    straining: isStraining(data.elimination_type, data.elimination_weight),
  };
}
