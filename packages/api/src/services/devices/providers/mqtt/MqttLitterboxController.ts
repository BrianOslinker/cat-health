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
  type StayAwakeDTO,
} from 'shared';
import {
  firmwareNotice,
  recordFirmwareResult,
} from '../../../firmware/deviceFirmware.ts';
import { saveBatteryReading } from '../../../battery/batteryHistory.ts';
import {
  boxLevelSignals,
  capacity,
  type BoxLevels,
} from '../../../litterbox/boxLevelSignals.ts';
import {
  BOX_ORDER_KINDS,
  BoxOrderRefused,
  boxOrderMessage,
  changeBoxSettings,
  getBoxOrders,
  orderBoxClean,
  recordBoxAnswers,
  takesOrders,
} from '../../../litterbox/boxOrders.ts';
import type { BoxOrderKind } from '../../../../database/types/BoxOrderTable.ts';
import { scaleFaultSignal } from '../../../litterbox/scaleFaultSignal.ts';
import { LitterboxVisitTracker } from '../../../litterbox/LitterboxVisitTracker.ts';
import type { BoxCheckInEvent, MqttMessageEvent } from '../../EventBus.ts';
import {
  batterySignal,
  measureSignal,
  signalStrengthSignal,
  timestampSignal,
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
  StayAwakeCapable,
} from '../../types.ts';
import {
  checkInTimeMs,
  contactFrom,
  contactFromVisit,
  nextCheckInMs,
  offlineAtMs,
  type BoxContact,
} from './boxContact.ts';
import {
  CHECK_IN_TOPIC,
  readAsleep,
  readAwake,
  readCheckIn,
  readJson,
  STATUS_TOPIC,
  supersedes,
  type HeardBox,
  type HeardCheckIn,
} from './heardBoxes.ts';
import type { ScaleFaultWatch } from './scaleFault.ts';
import type { StayAwake } from './stayAwake.ts';

const DAY_MS = 86_400_000;
const VISIT_RECORD_TOPIC = 'visit/last';
/** What stands on the scale, every 2 s while the app keeps the box awake. */
const LIVE_TOPIC = 'live';
/** Older than this, a live reading no longer says how things stand. */
const LIVE_FOR_MS = 10_000;
/** Holds the update waiting for the box. This controller alone publishes it. */
const FIRMWARE_NOTICE_TOPIC = 'cmd/firmware';
/** Hold what is asked of the box. This controller alone publishes them. */
const ORDER_TOPICS: Record<BoxOrderKind, string> = {
  settings: 'cmd/settings',
  clean: 'cmd/clean',
};
/** A check-in this late is missed, not just slow to connect. */
const LATE_MS = 5 * 60_000;
/** How long the broker may take to confirm a notice. */
const NOTICE_WAIT_MS = 2_000;
/** The interval a box is judged by until its check-in names its own. */
const DEFAULT_HEARTBEAT_S = 3600;
/** How long the broker has to replay a check-in before the stored one counts. */
const FIRST_CHECK_IN_WAIT_MS = 60_000;
/** An ESPHome node name, which is also the box's name on the home network. */
const HOST_NAME = /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i;

export interface MqttLitterboxOptions {
  /** `<prefix>/<node>`, the root of everything the box publishes. */
  topicRoot: string;
  /** What the box said before this controller was made. */
  heard?: HeardBox;
  /** Outlives the controller, so a restart does not forget a known fault. */
  scale: ScaleFaultWatch;
  stayAwake: StayAwake;
  broker: Pick<MqttTransport, 'publish' | 'onConnected'>;
}

/**
 * One litter box that sleeps and reaches the broker only when it wakes. It is
 * online for as long as it checks in on schedule, asleep or not, and offline
 * once `offlineAtMs` has passed. Its visit records take the same path as those
 * of a box that stays connected.
 */
export class MqttLitterboxController
  implements
    DeviceController,
    FirmwareUpdatable,
    StayAwakeCapable,
    BoxOrdersCapable,
    CatWeightHolder
{
  readonly deviceId: number;
  private readonly deps: ProviderDeps;
  private readonly accountId: number;
  private readonly options: MqttLitterboxOptions;
  /** From the last run, or from before the account last lost its broker. */
  private readonly storedContactMs: number | null;
  private readonly visits: LitterboxVisitTracker;
  private readonly onMqttMessage = (event: MqttMessageEvent) =>
    this.handleMessage(event);
  private heard: HeardCheckIn | undefined;
  private live: { reading: BoxLiveReading; atMs: number } | undefined;
  private contact: BoxContact | null = null;
  private readonly scale: ScaleFaultWatch;
  /** What the box last said, by a live check-in or its status, contact or none. */
  private saidAwake = false;
  private saidAsleep = false;
  /** Live check-ins heard since the box last ended a connection. */
  private liveCheckIns = 0;
  private overdue: NodeJS.Timeout | undefined;
  /** Set by an unreadable check-in and cleared by the next good one. */
  private unreadable = false;
  /** Results and notices, one at a time, so the last notice is the right one. */
  private firmwareWork: Promise<void> = Promise.resolve();
  /** Answers and orders, likewise. */
  private orderWork: Promise<void> = Promise.resolve();
  private readonly stopped = new AbortController();
  private stopAnnouncing: () => void = () => {};

  constructor(
    device: Device,
    deps: ProviderDeps,
    options: MqttLitterboxOptions,
  ) {
    this.deviceId = device.id;
    this.accountId = device.provider_account_id;
    this.storedContactMs = device.last_seen;
    this.deps = deps;
    this.options = options;
    this.scale = options.scale;
    this.visits = new LitterboxVisitTracker(this.deviceId, {
      db: deps.db,
      eventBus: deps.eventBus,
      logger: deps.logger,
      readCounters: () => ({}),
    });
  }

  async connect(): Promise<void> {
    this.deps.eventBus.unsubscribe('mqtt.message', this.onMqttMessage);
    this.deps.eventBus.subscribe('mqtt.message', this.onMqttMessage);

    const { heard } = this.options;
    if (heard?.checkIn) this.takeCheckIn(heard.checkIn);
    if (heard?.awake !== undefined) this.setAwake(heard.awake);
    this.saidAsleep = heard?.asleep === true;
    if (!this.contact) this.awaitFirstCheckIn();
    this.stopAnnouncing = this.options.broker.onConnected(() => {
      void this.announceFirmware();
      void this.announceBoxOrders();
    });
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
    await Promise.all([this.firmwareWork, this.orderWork]);
  }

  getStatus(): DeviceStatus {
    if (!this.contact) return 'unknown';
    return Date.now() < offlineAtMs(this.contact) ? 'online' : 'offline';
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
   * once another has come before it on this connection, or it is asleep.
   */
  noticeReading(): NoticeReading | null {
    if (!this.heard || !(this.saidAsleep || this.liveCheckIns > 1)) return null;
    const { checkIn, receivedAtMs, replayed } = this.heard;
    const atMs =
      checkInTimeMs(checkIn, receivedAtMs) ?? (replayed ? null : receivedAtMs);
    return atMs === null ? null : { send: checkIn.ota_send, atMs };
  }

  stayAwake(): StayAwakeDTO {
    const phase = this.options.stayAwake.phase();
    const { contact } = this;
    const dueMs = contact && !contact.awake ? nextCheckInMs(contact) : 0;
    return {
      state: phase.kind,
      until:
        phase.kind === 'awake' ? new Date(phase.untilMs).toISOString() : null,
      nextCheckIn: dueMs > Date.now() ? new Date(dueMs).toISOString() : null,
      webPage: this.webPage(),
    };
  }

  private webPage(): string | null {
    const project = this.lastCheckIn()?.project ?? '';
    const isReachable =
      this.getStatus() === 'online' &&
      this.contact?.awake &&
      HOST_NAME.test(project);
    return isReachable ? `http://${project}.local/` : null;
  }

  setStayAwake(on: boolean): Promise<void> {
    const { stayAwake } = this.options;
    return on ? stayAwake.start() : stayAwake.cancel();
  }

  async boxOrders(): Promise<BoxOrdersDTO | null> {
    const checkIn = this.lastCheckIn();
    if (!takesOrders(checkIn)) return null;
    const { contact } = this;
    const dueMs = contact && !contact.awake ? nextCheckInMs(contact) : null;
    const isDue = dueMs !== null && dueMs > Date.now();
    return {
      ...(await getBoxOrders(
        this.deps.db,
        this.deviceId,
        checkIn,
        this.noticeReading()?.atMs ?? null,
      )),
      live: this.liveReading(),
      nextCheckIn: isDue ? new Date(dueMs).toISOString() : null,
      isLate: dueMs !== null && Date.now() > dueMs + LATE_MS,
      webPage: this.webPage(),
    };
  }

  private liveReading(): BoxLiveReading | null {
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

  /**
   * Awake, a box takes a new weight at once, which may be in the middle of a
   * visit. Asleep it takes one at its next wake, which can still be a visit,
   * but only one.
   */
  heldCatWeights(): HeldCatWeight[] | 'busy' {
    const checkIn = this.lastCheckIn();
    if (!takesOrders(checkIn)) return [];
    if (this.contact?.awake) return 'busy';
    const { cat1, cat1_kg, cat2, cat2_kg } = checkIn;
    return [
      { name: cat1, kg: cat1_kg },
      { name: cat2, kg: cat2_kg },
    ].flatMap(({ name, kg }, index) =>
      name
        ? [{ slot: index + 1, name, grams: kg == null ? null : kg * 1000 }]
        : [],
    );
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
        await this.hold(ORDER_TOPICS[kind], message);
      }
    });
  }

  private queueOrderWork(work: () => Promise<void>): Promise<void> {
    this.orderWork = this.orderWork
      .then(work)
      .catch((error) => this.warnOf('settings and cleans', error));
    return this.orderWork;
  }

  private warnOf(what: string, error: unknown): void {
    if (this.stopped.signal.aborted) return;
    const reason = error instanceof Error ? error.message : String(error);
    this.deps.logger.warn(`[Litterbox ${this.deviceId}] ${what}: ${reason}`);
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

  /** Has the broker hold a message for the box, or nothing when it is empty. */
  private async hold(topic: string, message: string): Promise<void> {
    const { signal } = this.stopped;
    // By now the device may stand for another box.
    if (signal.aborted) return;
    const { broker, topicRoot } = this.options;
    const gaveUp = delay(NOTICE_WAIT_MS, undefined, { signal, ref: false });
    await Promise.race([
      broker.publish(`${topicRoot}/${topic}`, message, {
        qos: 1,
        retain: true,
      }),
      gaveUp.then(() => {
        throw new Error('the broker did not confirm the message');
      }),
    ]);
  }

  /** When the box was last there, or null until it is heard from. */
  lastContact(): BoxContact | null {
    return this.contact;
  }

  getSignals(): DeviceSignal[] {
    const checkIn = this.lastCheckIn();
    const fault = this.scale.fault();
    return [
      ...this.sleepSignals(),
      ...(fault ? [scaleFaultSignal(fault.sensors)] : []),
      ...(checkIn
        ? [...levelSignals(checkIn), ...checkInSignals(checkIn)]
        : []),
    ];
  }

  private sleepSignals(): DeviceSignal[] {
    const { contact } = this;
    if (!contact || contact.awake || this.getStatus() !== 'online') return [];
    return [
      timestampSignal(
        { key: DEVICE_SIGNAL_KEYS.SLEEP, icon: 'clock' },
        new Date(nextCheckInMs(contact)),
      ),
    ];
  }

  private handleMessage(event: MqttMessageEvent): void {
    if (event.accountId !== this.accountId) return;
    const { topicRoot } = this.options;
    switch (event.topic) {
      case `${topicRoot}/${CHECK_IN_TOPIC}`:
        return this.handleCheckIn(event);
      case `${topicRoot}/${STATUS_TOPIC}`:
        return this.handleStatus(event.payload);
      case `${topicRoot}/${LIVE_TOPIC}`:
        return this.handleLive(event);
      case `${topicRoot}/${VISIT_RECORD_TOPIC}`:
        return this.handleVisitRecord(event);
    }
  }

  private handleStatus(payload: Buffer): void {
    const awake = readAwake(payload);
    this.saidAsleep = readAsleep(payload);
    if (!awake) this.liveCheckIns = 0;
    this.setAwake(awake);
  }

  private handleLive({ payload, retain, held }: MqttMessageEvent): void {
    if (retain || held) return;
    const reading = readJson(BoxLiveReadingSchema, payload);
    if (reading) this.live = { reading, atMs: Date.now() };
  }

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
    if (!heard.replayed) {
      this.liveCheckIns += 1;
      this.saidAsleep = false;
    }
    this.takeCheckIn(heard);
  }

  private takeCheckIn(heard: HeardCheckIn): void {
    if (!supersedes(heard, this.heard)) return;
    this.heard = heard;
    const { checkIn, receivedAtMs, replayed } = heard;
    this.scale.hear(checkIn);
    const previous = this.contact ?? this.storedContact(checkIn.heartbeat_s);
    if (!replayed) this.saidAwake = true;
    this.setContact(contactFrom(checkIn, receivedAtMs, replayed, previous));

    const event: BoxCheckInEvent = { deviceId: this.deviceId, checkIn };
    this.deps.eventBus.publish('box.checkin', event);

    const sent = { atMs: checkInTimeMs(checkIn, receivedAtMs), replayed };
    // Without a time of its own, an old check-in cannot be placed.
    const readAtMs = sent.atMs ?? (replayed ? null : receivedAtMs);
    if (readAtMs !== null) void this.keepBattery(checkIn, readAtMs);
    void this.queueFirmwareWork(async () => {
      const { db } = this.deps;
      if (await recordFirmwareResult(db, this.deviceId, checkIn, sent)) {
        await this.publishNotice();
      }
    });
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

  private async keepBattery(checkIn: BoxCheckIn, atMs: number): Promise<void> {
    try {
      await saveBatteryReading(this.deps.db, this.deviceId, checkIn, atMs);
    } catch (error) {
      this.deps.logger.error(
        `[Litterbox ${this.deviceId}] battery reading not kept`,
        error,
      );
    }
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

  private setAwake(awake: boolean): void {
    this.saidAwake = awake;
    if (this.contact) this.contact = { ...this.contact, awake };
  }

  private setContact(contact: BoxContact | null): void {
    if (!contact || contact === this.contact) return;
    this.contact = { ...contact, awake: this.saidAwake };
    if (Date.now() < offlineAtMs(contact)) {
      this.deps.presence.reportOnline(this.deviceId, contact.atMs);
    }
    this.watch(contact, 0);
  }

  private storedContact(heartbeatS: number): BoxContact | null {
    if (this.storedContactMs === null) return null;
    return { atMs: this.storedContactMs, heartbeatS, awake: this.saidAwake };
  }

  /**
   * A broker that has lost its retained check-in leaves a box nothing to be
   * judged by, and a status stored as online would stand for ever.
   */
  private awaitFirstCheckIn(): void {
    const stored = this.storedContact(DEFAULT_HEARTBEAT_S);
    if (stored) this.watch(stored, FIRST_CHECK_IN_WAIT_MS);
  }

  /** Reports the box offline when `contact` runs out, `minWaitMs` from now at the soonest. */
  private watch(contact: BoxContact, minWaitMs: number): void {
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
function levelSignals(checkIn: BoxCheckIn): DeviceSignal[] {
  const { deep_clean_due: due, deep_clean_days: interval } = checkIn;
  return boxLevelSignals({
    wasteG: checkIn.waste_g ?? null,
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
function checkInSignals({
  battery_pct: percent,
  battery_v: volts,
  rssi,
  timeouts,
  fw,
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
  signals.push({
    key: DEVICE_SIGNAL_KEYS.FIRMWARE,
    label_key: `devices.signals.${DEVICE_SIGNAL_KEYS.FIRMWARE}`,
    value: {
      kind: 'text',
      key: 'devices.signals.values.firmware_build',
      params: { build: fw },
    },
    display: { kind: 'none' },
    icon: 'check',
    category: 'drawer',
  });
  return signals;
}
