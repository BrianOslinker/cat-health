import { setTimeout as delay } from 'node:timers/promises';

import {
  BoxLiveReadingSchema,
  decodeLitterboxVisitFrame,
  DEVICE_SIGNAL_KEYS,
  type BoxCheckIn,
  type BoxClean,
  type BoxLiveReading,
  type BoxOrdersDTO,
  type DeviceSignal,
  type DeviceStatus,
  type LitterboxVisitTrailer,
  type PatchBoxSettingsBodyDTO,
  type EntityDTO,
} from 'shared';
import type { BoxOrderKind } from '../../../../database/types/BoxOrderTable.ts';
import {
  cancelOvertakenSend,
  firmwareNotice,
  recordFirmwareResult,
} from '../../../firmware/deviceFirmware.ts';
import {
  boxLevelSignals,
  capacity,
  type BoxLevels,
} from '../../../litterbox/boxLevelSignals.ts';
import {
  catsOf,
  BOX_ORDER_KINDS,
  BoxOrderRefused,
  boxOrderMessage,
  changeBoxSettings,
  getBoxOrders,
  orderBoxClean,
  recordBoxAnswers,
  takesOrders,
} from '../../../litterbox/boxOrders.ts';
import { LitterboxVisitTracker } from '../../../litterbox/LitterboxVisitTracker.ts';
import type { BoxCheckInEvent, MqttMessageEvent } from '../../EventBus.ts';
import {
  batterySignal,
  measureSignal,
  signalStrengthSignal,
} from '../../signalBuilders.ts';
import { WIFI_RSSI_LADDER } from '../../signalStrength.ts';
import type {
  BoxOrdersCapable,
  CatWeightHolder,
  Device,
  DeviceController,
  FirmwareReport,
  FirmwareUpdatable,
  HeldCatWeight,
  MqttTransport,
  NoticeReading,
  ProviderDeps,
} from '../../types.ts';
import {
  checkInTimeMs,
  contactFrom,
  contactFromVisit,
  offlineAtMs,
  type BoxContact,
} from './boxContact.ts';
import {
  CHECK_IN_TOPIC,
  readCheckIn,
  readJson,
  STATUS_TOPIC,
  supersedes,
  type HeardBox,
  type HeardCheckIn,
} from './heardBoxes.ts';

const DAY_MS = 86_400_000;
const VISIT_RECORD_TOPIC = 'visit/last';
/** What stands on the scale, every second or two. */
const LIVE_TOPIC = 'live';
/** Older than this, a live reading no longer says how things stand. */
const LIVE_FOR_MS = 10_000;
/** Hold what is asked of the box. This controller alone publishes them. */
const ORDER_TOPICS: Record<BoxOrderKind, string> = {
  settings: 'cmd/settings',
  clean: 'cmd/clean',
};
/** Holds the update waiting for the box. This controller alone publishes it. */
const FIRMWARE_NOTICE_TOPIC = 'cmd/firmware';
/** How long the broker may take to confirm a notice. */
const NOTICE_WAIT_MS = 2_000;
/** The interval a box is judged by until its check-in names its own. */
const SLEEPING_HEARTBEAT_S = 3600;
/** How long the broker has to replay a check-in before the stored one counts. */
const FIRST_CHECK_IN_WAIT_MS = 60_000;
/** An ESPHome node name, which is also the box's name on the home network. */
const HOST_NAME = /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i;

/** When a box is there for what is asked of it. */
export type BoxWays = Pick<
  BoxOrdersDTO,
  'isAlwaysOn' | 'hasCalibrationPage' | 'nextCheckIn' | 'isLate'
>;

export interface MqttBoxOptions {
  /** `<prefix>/<node>`, the root of everything the box publishes. */
  topicRoot: string;
  /** What the box said before this controller was made. */
  heard?: HeardBox;
  broker: Pick<MqttTransport, 'publish' | 'onConnected'>;
}

/** A reading's name, its value if the box gave one, and how to show it. */
export type BoxReading = [
  name: string,
  value: string | number | null | undefined,
  more?: Partial<EntityDTO>,
];

/**
 * What every litter box on a broker has in common: check-ins, visit records,
 * live readings, firmware updates, and the settings and cleans the app asks of
 * it. When a box counts as online is for each kind to say.
 */
export abstract class MqttBoxController
  implements
    DeviceController,
    BoxOrdersCapable,
    CatWeightHolder,
    FirmwareUpdatable
{
  readonly deviceId: number;
  protected readonly deps: ProviderDeps;
  private readonly accountId: number;
  private readonly topicRoot: string;
  private readonly heardBefore: HeardBox | undefined;
  private readonly broker: MqttBoxOptions['broker'];
  /** From the last run, or from before the account last lost its broker. */
  protected readonly storedContactMs: number | null;
  private readonly visits: LitterboxVisitTracker;
  private readonly onMqttMessage = (event: MqttMessageEvent) =>
    this.handleMessage(event);
  protected heard: HeardCheckIn | undefined;
  private live: { reading: BoxLiveReading; atMs: number } | undefined;
  protected contact: BoxContact | null = null;
  /**
   * Whether it is connected, by what it or its will last said, contact or
   * none. Undefined until either has said anything.
   */
  protected awake: boolean | undefined;
  protected readonly firstHeartbeatS: number = SLEEPING_HEARTBEAT_S;
  /** Live check-ins heard since the box last ended a connection. */
  protected liveCheckIns = 0;
  private overdue: NodeJS.Timeout | undefined;
  /** Set by an unreadable check-in and cleared by the next good one. */
  private unreadable = false;
  /** Answers and orders, one at a time, so the last message is the right one. */
  private orderWork: Promise<void> = Promise.resolve();
  /** What it ran at the check-in before. */
  private build: string | undefined;
  /** All it has run since the app began to listen. */
  private readonly builds = new Set<string>();
  /** Results and notices, one at a time, so the last notice is the right one. */
  private firmwareWork: Promise<void> = Promise.resolve();
  protected readonly stopped = new AbortController();
  private stopAnnouncing: () => void = () => {};

  constructor(device: Device, deps: ProviderDeps, options: MqttBoxOptions) {
    this.deviceId = device.id;
    this.accountId = device.provider_account_id;
    this.storedContactMs = device.last_seen;
    this.deps = deps;
    this.topicRoot = options.topicRoot;
    this.heardBefore = options.heard;
    this.broker = options.broker;
    this.visits = new LitterboxVisitTracker(this.deviceId, {
      db: deps.db,
      eventBus: deps.eventBus,
      logger: deps.logger,
      readCounters: () => ({}),
    });
  }

  abstract getStatus(): DeviceStatus;
  abstract getSignals(): DeviceSignal[];
  abstract heldCatWeights(): HeldCatWeight[] | 'busy';
  protected abstract handleStatus(event: MqttMessageEvent): void;
  /** Whether a box last heard from then is online. */
  protected abstract isThere(contact: BoxContact): boolean;
  /** The last check-in by which the box had read what waited for it. */
  protected abstract ordersReadAtMs(): number | null;
  /** What the pages need to know of this kind of box. */
  protected abstract ways(): BoxWays;

  async connect(): Promise<void> {
    this.deps.eventBus.unsubscribe('mqtt.message', this.onMqttMessage);
    this.deps.eventBus.subscribe('mqtt.message', this.onMqttMessage);

    this.recall(this.heardBefore);
    if (!this.contact) this.awaitFirstCheckIn();
    this.stopAnnouncing = this.broker.onConnected(() => this.announce());
  }

  /** Takes in what the box said before this controller was made. */
  protected recall(heard: HeardBox | undefined): void {
    if (heard?.checkIn) this.takeCheckIn(heard.checkIn);
    if (heard?.awake !== undefined) this.setAwake(heard.awake);
  }

  /** Has the broker hold what waits for the box, at each connection to it. */
  protected announce(): void {
    void this.announceFirmware();
    void this.announceBoxOrders();
  }

  async disconnect(): Promise<void> {
    this.deps.eventBus.unsubscribe('mqtt.message', this.onMqttMessage);
    this.stopAnnouncing();
    this.stopped.abort();
    clearTimeout(this.overdue);
    this.visits.dispose();
    // Presence may have been told to forget the device by now.
    this.deps.presence.reportOffline(this.deviceId, {
      lastActivityMs: this.contact?.atMs ?? this.storedContactMs,
    });
    await Promise.all([this.orderWork, this.firmwareWork]);
  }

  lastCheckIn(): BoxCheckIn | null {
    return this.heard?.checkIn ?? null;
  }

  firmwareReport(): FirmwareReport | null {
    const checkIn = this.lastCheckIn();
    if (!checkIn) return null;
    const { fw, project, chip, slot } = checkIn;
    return { build: fw.toLowerCase(), project, chip, slot };
  }

  /**
   * At each connection the box first sends a check-in that still names the send
   * before, and a corrected one a moment later. So its last one counts only
   * once `noticeSettled` says it is not that first one.
   */
  noticeReading(): NoticeReading | null {
    if (!this.heard || !this.noticeSettled()) return null;
    const { checkIn, receivedAtMs, replayed } = this.heard;
    const atMs =
      checkInTimeMs(checkIn, receivedAtMs) ?? (replayed ? null : receivedAtMs);
    return atMs === null ? null : { send: checkIn.ota_send, atMs };
  }

  /** Whether another check-in has come before the last on this connection. */
  protected noticeSettled(): boolean {
    return this.liveCheckIns > 1;
  }

  announceFirmware(): Promise<void> {
    return this.queueFirmwareWork(() => this.publishNotice());
  }

  /** Never rejects: a notice that did not go out goes with the next connection. */
  private queueFirmwareWork(work: () => Promise<void>): Promise<void> {
    this.firmwareWork = this.firmwareWork
      .then(work)
      .catch((error) => this.warnOf('firmware update', error));
    return this.firmwareWork;
  }

  /** Reads what is waiting at the last moment, so it is never out of date. */
  private async publishNotice(): Promise<void> {
    const notice = await firmwareNotice(this.deps.db, this.deviceId);
    await this.hold(FIRMWARE_NOTICE_TOPIC, notice);
  }

  protected webPage(): string | null {
    const project = this.lastCheckIn()?.project ?? '';
    const isReachable =
      this.getStatus() === 'online' &&
      this.contact?.awake &&
      HOST_NAME.test(project);
    return isReachable ? `http://${project}.local/` : null;
  }

  async boxOrders(): Promise<BoxOrdersDTO | null> {
    const checkIn = this.lastCheckIn();
    if (!takesOrders(checkIn)) return null;
    return {
      ...(await getBoxOrders(
        this.deps.db,
        this.deviceId,
        checkIn,
        this.ordersReadAtMs(),
      )),
      live: this.liveReading(),
      ...this.ways(),
      webPage: this.webPage(),
    };
  }

  protected liveReading(): BoxLiveReading | null {
    const { live } = this;
    if (!live || !this.contact?.awake) return null;
    return Date.now() - live.atMs < LIVE_FOR_MS ? live.reading : null;
  }

  async changeBoxSettings(changes: PatchBoxSettingsBodyDTO): Promise<void> {
    const { db } = this.deps;
    await changeBoxSettings(db, this.deviceId, this.orderable(), changes);
    await this.announceOrders(['settings']);
  }

  async orderBoxClean(what: BoxClean | null): Promise<void> {
    const { db } = this.deps;
    await orderBoxClean(db, this.deviceId, this.orderable(), what);
    await this.announceOrders(['clean']);
  }

  announceBoxOrders(): Promise<void> {
    return this.announceOrders(BOX_ORDER_KINDS);
  }

  /** Its readings under the names its firmware has for them when direct. */
  getState(): { entities: EntityDTO[] } {
    const checkIn = this.lastCheckIn();
    const readings = checkIn ? this.readingsIn(checkIn) : [];
    return {
      entities: readings.flatMap(([name, value, more]) =>
        value == null
          ? []
          : [{ id: name, name, type: 'sensor', value, ...more }],
      ),
    };
  }

  protected readingsIn(checkIn: BoxCheckIn): BoxReading[] {
    return [
      [
        'Chip Temperature',
        checkIn.chip_temp_c,
        { unit: '°C', accuracyDecimals: 1 },
      ],
    ];
  }

  /** The cats the box knows, by their number in it. */
  protected catsIn(checkIn: BoxCheckIn): HeldCatWeight[] {
    return catsOf(checkIn).map(({ slot, name, kg }) => ({
      slot,
      name,
      grams: kg === null ? null : kg * 1000,
    }));
  }

  private orderable(): BoxCheckIn {
    const checkIn = this.lastCheckIn();
    if (takesOrders(checkIn)) return checkIn;
    throw new BoxOrderRefused('The box does not take changes from the app yet');
  }

  /** Never rejects: an order that did not go out goes with the next connection. */
  private announceOrders(kinds: readonly BoxOrderKind[]): Promise<void> {
    return this.queueOrderWork(async () => {
      for (const kind of kinds) {
        const message = await boxOrderMessage(
          this.deps.db,
          this.deviceId,
          kind,
        );
        // At QoS 1 the broker also queues it for a sleeping box, which would
        // then carry out an order that was taken back.
        await this.hold(ORDER_TOPICS[kind], message, 0);
      }
    });
  }

  private queueOrderWork(work: () => Promise<void>): Promise<void> {
    this.orderWork = this.orderWork
      .then(work)
      .catch((error) => this.warnOf('settings and cleans', error));
    return this.orderWork;
  }

  protected warnOf(what: string, error: unknown): void {
    if (this.stopped.signal.aborted) return;
    const reason = error instanceof Error ? error.message : String(error);
    this.deps.logger.warn(`[Litterbox ${this.deviceId}] ${what}: ${reason}`);
  }

  /** Has the broker hold a message for the box, or nothing when it is empty. */
  protected async hold(
    topic: string,
    message: string,
    qos: 0 | 1 = 1,
  ): Promise<void> {
    const { signal } = this.stopped;
    // By now the device may stand for another box.
    if (signal.aborted) return;
    const { broker, topicRoot } = this;
    const gaveUp = delay(NOTICE_WAIT_MS, undefined, { signal, ref: false });
    await Promise.race([
      broker.publish(`${topicRoot}/${topic}`, message, {
        qos,
        retain: true,
      }),
      gaveUp.then(() => {
        throw new Error('the broker did not take the message');
      }),
    ]);
  }

  /** When the box was last there, or null until it is heard from. */
  lastContact(): BoxContact | null {
    return this.contact;
  }

  private handleMessage(event: MqttMessageEvent): void {
    if (event.accountId !== this.accountId) return;
    const { topicRoot } = this;
    switch (event.topic) {
      case `${topicRoot}/${CHECK_IN_TOPIC}`:
        return this.handleCheckIn(event);
      case `${topicRoot}/${STATUS_TOPIC}`:
        return this.handleStatus(event);
      case `${topicRoot}/${LIVE_TOPIC}`:
        return this.handleLive(event);
      case `${topicRoot}/${VISIT_RECORD_TOPIC}`:
        return this.handleVisitRecord(event);
    }
  }

  private handleLive({ payload, retain, held }: MqttMessageEvent): void {
    if (retain || held) return;
    const reading = readJson(BoxLiveReadingSchema, payload);
    if (!reading) return;
    this.live = { reading, atMs: Date.now() };
    this.onLive();
  }

  protected onLive(): void {}

  private handleCheckIn(event: MqttMessageEvent): void {
    // An empty message is a retained one being cleared.
    if (event.payload.length === 0) return;
    const heard = readCheckIn(event, Date.now());
    if (!heard) {
      if (!this.unreadable) {
        this.deps.logger.warn(
          `[Litterbox ${this.deviceId}] ${event.topic}: check-in not usable`,
        );
      }
      this.unreadable = true;
      return;
    }
    this.unreadable = false;
    if (!heard.replayed) this.liveCheckIns += 1;
    this.takeCheckIn(heard);
  }

  private takeCheckIn(heard: HeardCheckIn): void {
    if (!supersedes(heard, this.heard)) return;
    this.heard = heard;
    const { checkIn, receivedAtMs, replayed } = heard;
    this.hearCheckIn(heard);
    const previous = this.contact ?? this.storedContact(checkIn.heartbeat_s);
    this.setContact(contactFrom(checkIn, receivedAtMs, replayed, previous));

    const event: BoxCheckInEvent = { deviceId: this.deviceId, checkIn };
    this.deps.eventBus.publish('box.checkin', event);

    this.keepCheckIn(heard);
    void this.queueOrderWork(async () => {
      const { db } = this.deps;
      const answered = await recordBoxAnswers(db, this.deviceId, checkIn);
      if (answered.length > 0) {
        void this.announceOrders(answered.map(({ kind }) => kind));
      }
      for (const { scoopedAt } of answered) {
        if (scoopedAt) await this.visits.recordToldScoop(scoopedAt);
      }
    });
  }

  /** Before the box's contact is moved. */
  protected hearCheckIn({ replayed }: HeardCheckIn): void {
    if (!replayed) this.awake = true;
  }

  /** What is stored of a check-in: here, what it says of firmware. */
  protected keepCheckIn({
    checkIn,
    receivedAtMs,
    replayed,
  }: HeardCheckIn): void {
    const sent = { atMs: checkInTimeMs(checkIn, receivedAtMs), replayed };
    const now = checkIn.fw.toLowerCase();
    const before = this.build;
    this.build = now;
    // One it ran before is an update undone, not a new one put on by hand.
    const isNew = before !== undefined && !this.builds.has(now);
    this.builds.add(now);
    void this.queueFirmwareWork(async () => {
      const { deviceId } = this;
      const { db } = this.deps;
      const ended = await recordFirmwareResult(db, deviceId, checkIn, sent);
      const overtaken =
        isNew &&
        (await cancelOvertakenSend(
          db,
          deviceId,
          { before, now },
          receivedAtMs,
        ));
      if (ended || overtaken) await this.publishNotice();
    });
  }

  private handleVisitRecord(event: MqttMessageEvent): void {
    const decoded = decodeLitterboxVisitFrame(event.payload);
    if (!decoded.ok) {
      this.deps.logger.warn(
        `[Litterbox ${this.deviceId}] ${event.topic}: visit record not usable (${decoded.reason})`,
      );
      return;
    }
    this.takeVisitTime(decoded.frame.trailer);
    this.visits
      .ingestFrame(decoded.frame, event.payload)
      .then((outcome) => {
        this.deps.logger.log(
          `[Litterbox ${this.deviceId}] ${event.topic}: ${outcome}`,
        );
      })
      .catch((error) => {
        this.deps.logger.error(
          `[Litterbox ${this.deviceId}] ${event.topic}: ingest failed`,
          error,
        );
      });
  }

  /** Only a contact already known is moved: a visit names no interval. */
  private takeVisitTime({ clock_valid, ended }: LitterboxVisitTrailer): void {
    if (!clock_valid || !this.contact) return;
    this.setContact(contactFromVisit(ended * 1000, Date.now(), this.contact));
  }

  protected setAwake(awake: boolean): void {
    this.awake = awake;
    if (this.contact) this.contact = { ...this.contact, awake };
  }

  protected setContact(contact: BoxContact | null): void {
    if (!contact || contact === this.contact) return;
    this.contact = { ...contact, awake: this.awake === true };
    if (this.isThere(this.contact)) this.reportThere(this.contact);
    this.watch(contact, 0);
  }

  protected reportThere({ atMs }: BoxContact): void {
    this.deps.presence.reportOnline(this.deviceId, atMs);
  }

  protected storedContact(heartbeatS: number): BoxContact | null {
    if (this.storedContactMs === null) return null;
    return {
      atMs: this.storedContactMs,
      heartbeatS,
      awake: this.awake === true,
    };
  }

  /**
   * A broker that has lost its retained check-in leaves a box nothing to be
   * judged by, and a status stored as online would stand for ever.
   */
  private awaitFirstCheckIn(): void {
    const stored = this.storedContact(this.firstHeartbeatS);
    if (stored) this.watch(stored, FIRST_CHECK_IN_WAIT_MS);
  }

  /** Reports the box offline when `contact` runs out, `minWaitMs` from now at the soonest. */
  protected watch(contact: BoxContact, minWaitMs: number): void {
    clearTimeout(this.overdue);
    const lost = () =>
      this.deps.presence.reportOffline(this.deviceId, {
        lastActivityMs: contact.atMs,
      });
    const waitMs = Math.max(offlineAtMs(contact) - Date.now(), minWaitMs);
    if (waitMs <= 0) {
      lost();
      return;
    }
    this.overdue = setTimeout(lost, waitMs);
    this.overdue.unref();
  }
}

/** What is in the box, as the box itself last worked it out. */
export function levelSignals(
  checkIn: BoxCheckIn,
  wasteThresholdG?: number,
): DeviceSignal[] {
  const { deep_clean_due: due, deep_clean_days: interval } = checkIn;
  return boxLevelSignals({
    wasteG: checkIn.waste_g ?? null,
    wasteThresholdG,
    litterRemainingKg: checkIn.litter_kg ?? null,
    litterFullKg: capacity(checkIn.litter_full_kg),
    litterLevelPercent: null,
    deepClean: deepCleanOf(due, interval),
    visitsSinceClean: checkIn.visits_since_clean ?? null,
  });
}

function deepCleanOf(
  due: number | null | undefined,
  interval: number | null | undefined,
): BoxLevels['deepClean'] {
  if (due != null) {
    return {
      daysRemaining: (due * 1000 - Date.now()) / DAY_MS,
      intervalDays: interval ?? undefined,
    };
  }
  return interval != null ? 'not_yet' : null;
}

/** The hardware readings a check-in carries; a box leaves out what it lacks. */
export function checkInSignals({
  battery_pct: percent,
  battery_v: volts,
  rssi,
  timeouts,
}: BoxCheckIn): DeviceSignal[] {
  const signals: DeviceSignal[] = [];
  if (percent != null) signals.push(batterySignal(percent));
  if (volts != null) {
    signals.push(
      measureSignal(
        {
          key: DEVICE_SIGNAL_KEYS.BATTERY_VOLTAGE,
          icon: 'battery',
          category: 'drawer',
        },
        volts,
        { unit: 'V', decimals: 2 },
      ),
    );
  }
  if (rssi != null) {
    signals.push(signalStrengthSignal(rssi, WIFI_RSSI_LADDER));
  }
  if (timeouts != null) {
    signals.push(
      measureSignal(
        {
          key: DEVICE_SIGNAL_KEYS.SCALE_MISSED_CHECKS,
          icon: 'scale',
          category: 'drawer',
        },
        timeouts,
      ),
    );
  }
  return signals;
}
