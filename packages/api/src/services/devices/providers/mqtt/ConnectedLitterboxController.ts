import {
  boxKind,
  MqttLitterboxConfigSchema,
  parseWithSchema,
  type BoxCheckIn,
  type DeviceSignal,
  type DeviceStatus,
} from 'shared';
import { takesOrders } from '../../../litterbox/boxOrders.ts';
import { baseUnstableSignal } from '../../../litterbox/baseUnstableSignal.ts';
import { scaleFaultSignal } from '../../../litterbox/scaleFaultSignal.ts';
import type { MqttMessageEvent } from '../../EventBus.ts';
import type { Device, HeldCatWeight, ProviderDeps } from '../../types.ts';
import { checkInTimeMs, offlineAtMs, type BoxContact } from './boxContact.ts';
import { readAwake, type HeardBox, type HeardCheckIn } from './heardBoxes.ts';
import {
  checkInSignals,
  levelSignals,
  MqttBoxController,
  type BoxReading,
  type BoxWays,
  type MqttBoxOptions,
} from './MqttBoxController.ts';
import { sensorsIn } from './scaleFault.ts';

/** The interval it is judged by until its check-in names its own. */
const HEARTBEAT_S = 300;

/** Whether a device row stands for a box this controller runs. */
export const staysConnected = (device: Device): boolean =>
  boxKind({ provider: 'mqtt', config: device.config }) === 'connected';

/**
 * One litter box on mains power, connected to the broker all the time. It is
 * online while it or its will has not said otherwise, and for as long as its
 * check-ins keep coming: the broker may hold `online` from a box long gone.
 */
export class ConnectedLitterboxController extends MqttBoxController {
  protected readonly firstHeartbeatS = HEARTBEAT_S;
  private readonly wasteThresholdG: number | undefined;
  /** The last check-in by which it could have taken an order. */
  private couldTakeAtMs: number | null = null;

  constructor(device: Device, deps: ProviderDeps, options: MqttBoxOptions) {
    super(device, deps, options);
    this.wasteThresholdG = parseWithSchema(
      MqttLitterboxConfigSchema,
      device.config,
    )?.wasteThresholdG;
  }

  /** Its status comes first: a check-in from before proves nothing now. */
  protected recall(heard: HeardBox | undefined): void {
    this.awake = heard?.awake;
    const checkIn = heard?.checkIn && { ...heard.checkIn, replayed: true };
    super.recall({ ...heard, checkIn });
  }

  getStatus(): DeviceStatus {
    if (this.awake === false) return 'offline';
    if (this.awake === undefined || !this.contact) return 'unknown';
    return this.isThere(this.contact) ? 'online' : 'offline';
  }

  /** What the broker replays of a box that is gone must not bring it back. */
  protected isThere(contact: BoxContact): boolean {
    return this.awake === true && Date.now() < offlineAtMs(contact);
  }

  protected handleStatus({ payload, retain, held }: MqttMessageEvent): void {
    // An empty message is a retained one being cleared.
    if (payload.length === 0) return;
    const awake = readAwake(payload);
    this.setAwake(awake);
    if (!awake) {
      this.liveCheckIns = 0;
      this.deps.presence.reportOffline(this.deviceId, {
        lastActivityMs: this.contact?.atMs ?? this.storedContactMs,
      });
      return;
    }
    if (retain || held) this.setContact(this.contact && { ...this.contact });
    else this.setContact(this.contactNow());
  }

  protected onLive(): void {
    this.awake = true;
    const contact = this.contactNow();
    this.contact = contact;
    // Comes every second, and this writes to the database once a minute.
    this.deps.presence.recordActivity(this.deviceId, contact.atMs);
    this.watch(contact, 0);
  }

  private contactNow(): BoxContact {
    const { atMs = 0, heartbeatS = HEARTBEAT_S } = this.contact ?? {};
    return { atMs: Math.max(Date.now(), atMs), heartbeatS, awake: true };
  }

  /**
   * Right after it connects, the box checks in before it has read what waits
   * for it. With a cat inside it holds back what it has read.
   */
  protected hearCheckIn(heard: HeardCheckIn): void {
    super.hearCheckIn(heard);
    if (heard.replayed || this.liveCheckIns < 2) return;
    if (this.liveReading()?.cat_inside) return;
    this.couldTakeAtMs =
      checkInTimeMs(heard.checkIn, heard.receivedAtMs) ?? heard.receivedAtMs;
  }

  protected ordersReadAtMs(): number | null {
    if (this.liveCheckIns < 2 || this.liveReading()?.cat_inside) return null;
    return this.couldTakeAtMs;
  }

  protected ways(): BoxWays {
    return {
      isAlwaysOn: true,
      hasCalibrationPage: this.lastCheckIn()?.cal_page === true,
      nextCheckIn: null,
      isLate: false,
    };
  }

  /** It takes a new weight at once, which must not be in the middle of a visit. */
  heldCatWeights(): HeldCatWeight[] | 'busy' {
    const checkIn = this.lastCheckIn();
    if (!takesOrders(checkIn)) return [];
    return this.liveReading()?.cat_inside === false
      ? this.catsIn(checkIn)
      : 'busy';
  }

  getSignals(): DeviceSignal[] {
    const checkIn = this.lastCheckIn();
    if (!checkIn) return [];
    return [
      ...(checkIn.scale_problem
        ? [scaleFaultSignal(sensorsIn(checkIn.missing_cells_mask ?? 0))]
        : []),
      ...(checkIn.base_unstable ? [baseUnstableSignal()] : []),
      ...levelSignals(checkIn, this.wasteThresholdG),
      ...checkInSignals(checkIn),
    ];
  }

  protected readingsIn(checkIn: BoxCheckIn): BoxReading[] {
    const live = this.liveReading();
    return [
      ['Box State', live?.box_state ?? checkIn.box_state],
      ['Zero Drift', checkIn.zero_drift_g, { unit: 'g', accuracyDecimals: 0 }],
      [
        'Calibration Last Performed',
        checkIn.calibrated_at,
        { deviceClass: 'timestamp' },
      ],
      [
        'Measured Box Weight',
        checkIn.measured_box_g,
        { unit: 'g', accuracyDecimals: 0 },
      ],
      ['Scale Wobble', checkIn.wobble_g, { unit: 'g', accuracyDecimals: 0 }],
      [
        'Litter Added',
        checkIn.litter_added_g,
        { unit: 'g', accuracyDecimals: 0 },
      ],
      ['Raw Weight', live?.kg, { unit: 'kg', accuracyDecimals: 3 }],
      ['Tared Weight', live?.tared_g, { unit: 'g', accuracyDecimals: 0 }],
      ['Uptime', checkIn.uptime_s, { unit: 's' }],
      ['Reset Reason', checkIn.reset_reason],
      ...super.readingsIn(checkIn),
    ];
  }

  protected keepCheckIn(): void {}
}
