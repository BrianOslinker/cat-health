import type {
  BoxCheckIn,
  DeviceSignal,
  DeviceStatus,
  StayAwakeDTO,
} from 'shared';
import { DEVICE_SIGNAL_KEYS } from 'shared';
import { saveBatteryReading } from '../../../battery/batteryHistory.ts';
import {
  cancelOvertakenSend,
  firmwareNotice,
  recordFirmwareResult,
} from '../../../firmware/deviceFirmware.ts';
import { takesOrders } from '../../../litterbox/boxOrders.ts';
import { baseUnstableSignal } from '../../../litterbox/baseUnstableSignal.ts';
import { scaleFaultSignal } from '../../../litterbox/scaleFaultSignal.ts';
import type { MqttMessageEvent } from '../../EventBus.ts';
import { timestampSignal } from '../../signalBuilders.ts';
import type {
  Device,
  FirmwareReport,
  FirmwareUpdatable,
  HeldCatWeight,
  NoticeReading,
  ProviderDeps,
  StayAwakeCapable,
} from '../../types.ts';
import {
  checkInTimeMs,
  nextCheckInMs,
  offlineAtMs,
  type BoxContact,
} from './boxContact.ts';
import {
  readAsleep,
  readAwake,
  type HeardBox,
  type HeardCheckIn,
} from './heardBoxes.ts';
import {
  checkInSignals,
  levelSignals,
  MqttBoxController,
  type BoxWays,
  type MqttBoxOptions,
} from './MqttBoxController.ts';
import type { ScaleFaultWatch } from './scaleFault.ts';
import type { StayAwake } from './stayAwake.ts';

/** Holds the update waiting for the box. This controller alone publishes it. */
const FIRMWARE_NOTICE_TOPIC = 'cmd/firmware';
/** A check-in this late is missed, not just slow to connect. */
const LATE_MS = 5 * 60_000;

export interface MqttLitterboxOptions extends MqttBoxOptions {
  /** Outlives the controller, so a restart does not forget a known fault. */
  scale: ScaleFaultWatch;
  stayAwake: StayAwake;
}

/**
 * One litter box that sleeps and reaches the broker only when it wakes. It is
 * online for as long as it checks in on schedule, asleep or not, and offline
 * once `offlineAtMs` has passed. Its visit records take the same path as those
 * of a box that stays connected.
 */
export class MqttLitterboxController
  extends MqttBoxController
  implements FirmwareUpdatable, StayAwakeCapable
{
  private readonly scale: ScaleFaultWatch;
  private readonly awakeRequest: StayAwake;
  private saidAsleep = false;
  /** What it ran at the check-in before. */
  private build: string | undefined;
  /** All it has run since the app began to listen. */
  private readonly builds = new Set<string>();
  /** Results and notices, one at a time, so the last notice is the right one. */
  private firmwareWork: Promise<void> = Promise.resolve();

  constructor(
    device: Device,
    deps: ProviderDeps,
    options: MqttLitterboxOptions,
  ) {
    super(device, deps, options);
    this.scale = options.scale;
    this.awakeRequest = options.stayAwake;
  }

  protected recall(heard: HeardBox | undefined): void {
    super.recall(heard);
    this.saidAsleep = heard?.asleep === true;
  }

  protected announce(): void {
    void this.announceFirmware();
    super.announce();
  }

  async disconnect(): Promise<void> {
    await Promise.all([super.disconnect(), this.firmwareWork]);
  }

  getStatus(): DeviceStatus {
    if (!this.contact) return 'unknown';
    return this.isThere(this.contact) ? 'online' : 'offline';
  }

  protected isThere(contact: BoxContact): boolean {
    return Date.now() < offlineAtMs(contact);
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
    const phase = this.awakeRequest.phase();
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

  setStayAwake(on: boolean): Promise<void> {
    return on ? this.awakeRequest.start() : this.awakeRequest.cancel();
  }

  protected ordersReadAtMs(): number | null {
    return this.noticeReading()?.atMs ?? null;
  }

  protected ways(): BoxWays {
    const { contact } = this;
    const dueMs = contact && !contact.awake ? nextCheckInMs(contact) : null;
    const isDue = dueMs !== null && dueMs > Date.now();
    return {
      isAlwaysOn: false,
      hasCalibrationPage: true,
      nextCheckIn: isDue ? new Date(dueMs).toISOString() : null,
      isLate: dueMs !== null && Date.now() > dueMs + LATE_MS,
    };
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
    return this.catsIn(checkIn);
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

  getSignals(): DeviceSignal[] {
    const checkIn = this.lastCheckIn();
    const fault = this.scale.fault();
    return [
      ...this.sleepSignals(),
      ...(fault ? [scaleFaultSignal(fault.sensors)] : []),
      ...(checkIn?.base_unstable ? [baseUnstableSignal()] : []),
      ...(checkIn
        ? [
            ...levelSignals(checkIn),
            ...checkInSignals(checkIn),
            buildSignal(checkIn),
          ]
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

  protected handleStatus({ payload }: MqttMessageEvent): void {
    const awake = readAwake(payload);
    this.saidAsleep = readAsleep(payload);
    if (!awake) this.liveCheckIns = 0;
    this.setAwake(awake);
  }

  protected hearCheckIn(heard: HeardCheckIn): void {
    super.hearCheckIn(heard);
    if (!heard.replayed) this.saidAsleep = false;
    this.scale.hear(heard.checkIn);
  }

  protected keepCheckIn({
    checkIn,
    receivedAtMs,
    replayed,
  }: HeardCheckIn): void {
    const sent = { atMs: checkInTimeMs(checkIn, receivedAtMs), replayed };
    // Without a time of its own, an old check-in cannot be placed.
    const readAtMs = sent.atMs ?? (replayed ? null : receivedAtMs);
    if (readAtMs !== null) void this.keepBattery(checkIn, readAtMs);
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
}

function buildSignal({ fw }: BoxCheckIn): DeviceSignal {
  return {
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
  };
}
