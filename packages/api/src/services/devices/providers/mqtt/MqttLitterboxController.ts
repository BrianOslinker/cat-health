import type {
  BoxCheckIn,
  DeviceSignal,
  DeviceStatus,
  StayAwakeDTO,
} from 'shared';
import { DEVICE_SIGNAL_KEYS } from 'shared';
import { saveBatteryReading } from '../../../battery/batteryHistory.ts';
import { takesOrders } from '../../../litterbox/boxOrders.ts';
import { baseUnstableSignal } from '../../../litterbox/baseUnstableSignal.ts';
import { scaleFaultSignal } from '../../../litterbox/scaleFaultSignal.ts';
import type { MqttMessageEvent } from '../../EventBus.ts';
import { timestampSignal } from '../../signalBuilders.ts';
import type {
  Device,
  HeldCatWeight,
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
  implements StayAwakeCapable
{
  private readonly scale: ScaleFaultWatch;
  private readonly awakeRequest: StayAwake;
  private saidAsleep = false;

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

  getStatus(): DeviceStatus {
    if (!this.contact) return 'unknown';
    return this.isThere(this.contact) ? 'online' : 'offline';
  }

  protected isThere(contact: BoxContact): boolean {
    return Date.now() < offlineAtMs(contact);
  }

  /** Asleep, it has no more to say: its last check-in stands. */
  protected noticeSettled(): boolean {
    return this.saidAsleep || super.noticeSettled();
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

  protected keepCheckIn(heard: HeardCheckIn): void {
    const { checkIn, receivedAtMs, replayed } = heard;
    // Without a time of its own, an old check-in cannot be placed.
    const readAtMs =
      checkInTimeMs(checkIn, receivedAtMs) ?? (replayed ? null : receivedAtMs);
    if (readAtMs !== null) void this.keepBattery(checkIn, readAtMs);
    super.keepCheckIn(heard);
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
