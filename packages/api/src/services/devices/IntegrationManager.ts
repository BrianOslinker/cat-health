import type { Kysely } from 'kysely';
import {
  isRecord,
  type DeviceType,
  type ProviderAccountHealthDTO,
} from 'shared';
import { MediaManager } from '../media/MediaManager.ts';
import type { Database } from '../../database/index.ts';
import type { Device } from '../../database/types/DeviceTable.ts';
import type { ProviderAccount } from '../../database/types/ProviderAccountTable.ts';
import type { EventBus } from './EventBus.ts';
import type {
  AccountManager,
  CameraFrameSource,
  DeviceCommands,
  DeviceController,
  DeviceDirectory,
  DeviceIntegrationContext,
  DeviceProvider,
  FirmwareReport,
  LiveControllerResult,
  ProviderDeps,
  ProviderListing,
} from './types.ts';
import { dropBoxOrders } from '../litterbox/boxOrders.ts';
import { isBoxOrdersCapable, isFirmwareUpdatable } from './types.ts';
import { isDeviceReachable } from './deviceEnablement.ts';
import { DevicePresence } from './DevicePresence.ts';
import { recordDeviceEvent } from '../events/recordDeviceEvent.ts';
import { recordEnablementTransition } from './deviceEnablementEvents.ts';
import {
  DEFAULT_RETRY_POLICY,
  describeProviderError,
  ProviderPermanentError,
  PublishingWithdrawRefused,
} from './providerFailure.ts';
import {
  cancelFirmwareSend,
  removeDeviceFirmware,
} from '../firmware/deviceFirmware.ts';
import { AccountEntry } from './AccountEntry.ts';
import {
  applyAccountOverride,
  type AccountOverrides,
} from './accountOverrides.ts';

/** How long shutdown keeps visit listeners up for a broker account to stop. */
const BROKER_STOP_WAIT_MS = 2_000;

export class IntegrationManager
  implements DeviceDirectory, DeviceIntegrationContext
{
  private providers = new Map<string, DeviceProvider>();
  /** One per account started this run; a switched-off account's is stopped. */
  private readonly accounts = new Map<number, AccountEntry>();
  private deps: ProviderDeps;
  private mediaManager: MediaManager;
  private readonly presence: DevicePresence;
  private onSnapshotBuffer?: (deviceId: number, buffer: Buffer) => void;
  private readFrames?: CameraFrameSource['frames'];
  private readonly retiredListeners = new Set<(deviceId: number) => void>();
  /** Kept for the time an account is down and its controllers are gone. */
  private readonly firmwareReports = new Map<number, FirmwareReport>();
  private readonly overrides: AccountOverrides;
  constructor(
    db: Kysely<Database>,
    eventBus: EventBus,
    overrides: AccountOverrides = {},
  ) {
    this.overrides = overrides;
    this.mediaManager = new MediaManager(db);
    this.presence = new DevicePresence({
      db,
      eventBus,
      recordDeviceEvent: (input) => recordDeviceEvent({ db, eventBus }, input),
    });
    this.deps = {
      db,
      eventBus,
      logger: console,
      mediaManager: this.mediaManager,
      directory: this,
      accounts: this,
      presence: this.presence,
      onSnapshotBuffer: (deviceId, buffer) => {
        this.onSnapshotBuffer?.(deviceId, buffer);
      },
      cameraFrames: {
        frames: async (deviceIds, maxEdgePx) =>
          (await this.readFrames?.(deviceIds, maxEdgePx)) ?? new Map(),
      },
    };
  }

  /**
   * Preview cache write-through, and the frames accounts read back from it.
   * Live `getSnapshotBuffer` always hits the camera; this is how a successful
   * fetch also updates the last frame.
   */
  bindPreviewCache(cache: {
    remember: (deviceId: number, jpeg: Buffer) => void;
    forget: (deviceId: number) => void;
    getFrames: CameraFrameSource['frames'];
  }): void {
    this.onSnapshotBuffer = (deviceId, buffer) =>
      cache.remember(deviceId, buffer);
    this.readFrames = (deviceIds, maxEdgePx) =>
      cache.getFrames(deviceIds, maxEdgePx);
    this.onControllerRetired((deviceId) => cache.forget(deviceId));
  }

  /**
   * The device writes accounts relay, such as commands taken over MQTT.
   * Bound before `initialize`, since each account keeps the deps it starts with.
   */
  bindDeviceControl(controls: DeviceCommands): void {
    this.deps = { ...this.deps, controls };
  }

  /**
   * Hear about every controller this manager tears down, whether one device
   * was invalidated or its whole account was reinitialized. Anything holding
   * per-controller state (cached frames, in-flight writes) drops it here.
   * Returns the unsubscribe.
   */
  onControllerRetired(listener: (deviceId: number) => void): () => void {
    this.retiredListeners.add(listener);
    return () => this.retiredListeners.delete(listener);
  }

  private retireController(deviceId: number): void {
    for (const listener of this.retiredListeners) listener(deviceId);
  }

  getPresence(): DevicePresence {
    return this.presence;
  }

  getMediaManager(): MediaManager {
    return this.mediaManager;
  }

  registerProvider(provider: DeviceProvider) {
    this.providers.set(provider.name, provider);
  }

  getProviders(): ProviderListing[] {
    return Array.from(this.providers.values()).map((p) => ({
      name: p.name,
      internal: p.internal ?? false,
      category: p.category,
      capabilities: p.capabilities,
    }));
  }

  validateAccountConfig(providerName: string, config: unknown): boolean {
    const provider = this.providers.get(providerName);
    if (!provider) return false;
    return provider.validateAccountConfig(config);
  }

  normalizeAccountConfig(
    providerName: string,
    config: Record<string, unknown>,
  ): Record<string, unknown> {
    const provider = this.providers.get(providerName);
    return provider?.normalizeAccountConfig?.(config) ?? config;
  }

  normalizeDeviceConfig(
    providerName: string,
    device: { type: DeviceType; config: Record<string, unknown> },
  ): Record<string, unknown> {
    const provider = this.providers.get(providerName);
    return provider?.normalizeDeviceConfig?.(device) ?? device.config;
  }

  pointsElsewhere(
    providerName: string,
    args: { previousConfig: unknown; nextConfig: unknown },
  ): boolean {
    return this.providers.get(providerName)?.pointsElsewhere?.(args) ?? false;
  }

  externalIdFor(providerName: string, config: unknown): string | undefined {
    return this.providers.get(providerName)?.externalIdFor?.(config);
  }

  deviceModel(
    providerName: string,
    device: { type: DeviceType; config: unknown },
  ): string | null {
    return this.providers.get(providerName)?.deviceModel?.(device) ?? null;
  }

  async probeAccountConfig(providerName: string, config: unknown) {
    const provider = this.providers.get(providerName);
    if (!provider) {
      throw new Error(`Provider ${providerName} not found`);
    }
    await provider.probeAccountConfig?.(config);
  }

  reconcileRuntimeState(
    providerName: string,
    args: {
      previousConfig: unknown;
      nextConfig: unknown;
      runtimeState: unknown;
    },
  ): Record<string, unknown> {
    const provider = this.providers.get(providerName);
    // isRecord rejects arrays, so a `[]` runtime_state cannot be echoed back
    // and re-persisted as '[]'.
    const current = isRecord(args.runtimeState) ? args.runtimeState : {};
    if (!provider?.reconcileRuntimeState) return current;
    return provider.reconcileRuntimeState(args);
  }

  async validateAccountConfigChange(
    accountId: number,
    providerName: string,
    args: { previousConfig: unknown; nextConfig: unknown },
  ): Promise<string | null> {
    const provider = this.providers.get(providerName);
    // Only count devices when a provider actually cares — this runs on every
    // account config PATCH.
    if (!provider?.validateAccountConfigChange) return null;

    const row = await this.deps.db
      .selectFrom('device')
      .select((eb) => eb.fn.countAll().as('device_count'))
      .where('provider_account_id', '=', accountId)
      .executeTakeFirst();

    return provider.validateAccountConfigChange({
      ...args,
      registeredDeviceCount: Number(row?.device_count ?? 0),
    });
  }

  async initialize() {
    await this.mediaManager.initialize();
    await this.presence.hydrateAll();

    // Load all provider accounts
    const accounts = await this.deps.db
      .selectFrom('provider_account')
      .selectAll()
      .where('enabled', '=', 1) // Assuming 1 is true in SQLite/Kysely mapping
      .execute();

    // A broker hands over its kept messages as soon as it is dialled, so the
    // accounts that listen for visits are up before anything else starts.
    const listeners = accounts.filter((account) =>
      this.listensForVisits(account.provider),
    );
    await this.startAccounts(listeners);
    await this.startAccounts(
      accounts.filter((account) => !listeners.includes(account)),
    );
  }

  /**
   * Whether an account judges litter box visits that arrive over a broker it
   * does not hold itself. Starting one reads the database and awaits no remote.
   */
  private listensForVisits(providerName: string): boolean {
    const capabilities = this.providers.get(providerName)?.capabilities;
    return (
      capabilities?.supports_visit_rules === true &&
      capabilities.offers_mqtt_transport !== true
    );
  }

  /**
   * Side by side: a start never throws, and one account waiting out a slow
   * remote must not hold up the others or the server's listen.
   */
  private async startAccounts(accounts: ProviderAccount[]): Promise<void> {
    await Promise.all(
      accounts.map((account) => this.entryFor(account)?.start()),
    );
  }

  async initializeAccount(accountId: number) {
    const account = await this.deps.db
      .selectFrom('provider_account')
      .selectAll()
      .where('id', '=', accountId)
      .executeTakeFirst();

    if (!account) {
      throw new Error(`Account ${accountId} not found`);
    }

    const provider = this.providers.get(account.provider);
    if (!provider) {
      throw new Error(`Provider ${account.provider} not found`);
    }

    const devices = await this.deps.db
      .selectFrom('device')
      .select(['id', 'enabled'])
      .where('provider_account_id', '=', accountId)
      .execute();

    // Teardown disconnects every controller, and a disconnect reports offline.
    // That is our own doing, so it must not reach the timeline as an outage.
    for (const device of devices) {
      this.presence.forget(device.id);
      this.retireController(device.id);
    }

    // Stopping also voids whatever retry was pending: what follows is either
    // off or a fresh start.
    const entry = this.entryFor(account);
    await entry?.stop();

    // After the shutdown so no suppressed teardown can trail it, and before
    // the manager below reconnects so an `enabled` always precedes its
    // `online`.
    for (const device of devices) {
      await recordEnablementTransition(
        this.deps,
        device.id,
        { enabled: device.enabled, account_enabled: account.enabled },
        'account',
      );
    }

    // Quiet rather than throwing: callers want the runtime to match the row,
    // not to start this account. `initialize()` skips disabled accounts the
    // same way at startup.
    if (!account.enabled) return;

    // Before the manager reconnects, so the `online` that follows is heard.
    // Devices switched off individually stay suppressed.
    for (const device of devices) {
      if (device.enabled) await this.presence.resume(device.id);
    }

    await entry?.start();
  }

  /** The account's entry, made on first use; `undefined` for an unknown provider. */
  private entryFor(account: ProviderAccount): AccountEntry | undefined {
    if (!this.providers.has(account.provider)) {
      console.warn(
        `Provider ${account.provider} not found for account ${account.id}`,
      );
      return undefined;
    }
    return this.accounts.get(account.id) ?? this.createEntry(account.id);
  }

  /** The provider is looked up per start, from the row that start loaded. */
  private createEntry(accountId: number): AccountEntry {
    const entry = new AccountEntry({
      accountId,
      createManager: (account, health) => {
        const provider = this.providers.get(account.provider);
        if (!provider) {
          throw new ProviderPermanentError(
            `Provider ${account.provider} not found`,
          );
        }
        const deps = { ...this.deps, health };
        const override = this.overrides[account.id];
        if (!override) return provider.createAccountManager(account, deps);

        const effective = applyAccountOverride(account, override);
        if (!provider.validateAccountConfig(effective.config)) {
          throw new ProviderPermanentError(
            `Account override for ${account.id} leaves an invalid ${account.provider} config`,
          );
        }
        return provider.createAccountManager(effective, deps);
      },
      retryPolicy: (account) =>
        this.providers.get(account.provider)?.retryPolicy ??
        DEFAULT_RETRY_POLICY,
      loadAccount: () =>
        this.deps.db
          .selectFrom('provider_account')
          .selectAll()
          .where('id', '=', accountId)
          .executeTakeFirst(),
      onDown: () => this.takeAccountDevicesDown(accountId),
      logger: console,
    });
    this.accounts.set(accountId, entry);
    return entry;
  }

  /**
   * An account that lost its remote takes its devices with it: offline, with
   * the account as the cause, and their controllers retired.
   */
  private async takeAccountDevicesDown(accountId: number): Promise<void> {
    const devices = await this.deps.db
      .selectFrom('device')
      .select(['id', 'enabled'])
      .where('provider_account_id', '=', accountId)
      .execute();
    const manager = this.getAccountManager(accountId);
    for (const device of devices) {
      const controller = manager?.runningController?.(device.id);
      if (controller && isFirmwareUpdatable(controller)) {
        const report = controller.firmwareReport();
        if (report) this.firmwareReports.set(device.id, report);
      }
      if (device.enabled) {
        this.presence.reportOffline(device.id, { cause: 'account' });
      }
      this.retireController(device.id);
    }
  }

  /** `null` for an account that is not running: switched off, or unknown. */
  /**
   * Clear what a publishing account left at its destination and forget it.
   * False when the account's provider publishes nothing. Refused, as
   * `PublishingWithdrawRefused`, while the account is switched on or its
   * destination cannot be reached.
   */
  async withdrawPublished(account: ProviderAccount): Promise<boolean> {
    const provider = this.providers.get(account.provider);
    if (!provider?.withdrawPublished) return false;
    // A running account would announce everything again on its next pass.
    if (account.enabled) {
      throw new PublishingWithdrawRefused(
        'Switch the account off before removing what it published',
      );
    }
    const runtimeState = await provider
      .withdrawPublished(account, this.deps)
      .catch((error: unknown) => {
        throw new PublishingWithdrawRefused(describeProviderError(error), {
          cause: error,
        });
      });
    await this.deps.db
      .updateTable('provider_account')
      .set({ runtime_state: runtimeState })
      .where('id', '=', account.id)
      .execute();
    return true;
  }

  getAccountHealth(accountId: number): ProviderAccountHealthDTO | null {
    return this.accounts.get(accountId)?.getHealth() ?? null;
  }

  getAccountManager(accountId: number): AccountManager | undefined {
    return this.accounts.get(accountId)?.manager;
  }

  /** Inject a pre-built account manager without provider initialization (test seam). */
  registerAccountManager(accountId: number, manager: AccountManager): void {
    (this.accounts.get(accountId) ?? this.createEntry(accountId)).adopt(
      manager,
    );
  }

  /** Teardown cached controller for a device so next use gets fresh config (e.g. after PATCH device). */
  async invalidateDeviceController(deviceId: number): Promise<void> {
    this.retireController(deviceId);
    const device = await this.deps.db
      .selectFrom('device')
      .select(['provider_account_id'])
      .where('id', '=', deviceId)
      .executeTakeFirst();
    if (!device) return;
    const manager = this.getAccountManager(device.provider_account_id);
    if (manager?.invalidateDeviceController) {
      await manager.invalidateDeviceController(deviceId);
    }
  }

  /** What a device said it can take before its account last went down. */
  lastFirmwareReport(deviceId: number): FirmwareReport | null {
    return this.firmwareReports.get(deviceId) ?? null;
  }

  /**
   * Leaves nothing waiting for the hardware a device stood for. Without a
   * broker its messages stay there: the code in an update notice opens nothing
   * any more, but a box that sleeps may still take an order.
   */
  private async withdrawWaiting(deviceId: number): Promise<void> {
    this.firmwareReports.delete(deviceId);
    await cancelFirmwareSend(this.deps.db, deviceId);
    await dropBoxOrders(this.deps.db, deviceId);
    const device = await this.deps.db
      .selectFrom('device')
      .select('provider_account_id')
      .where('id', '=', deviceId)
      .executeTakeFirst();
    if (!device) return;
    const controller = this.getAccountManager(
      device.provider_account_id,
    )?.runningController?.(deviceId);
    if (controller && isFirmwareUpdatable(controller)) {
      await controller.announceFirmware();
    }
    if (controller && isBoxOrdersCapable(controller)) {
      await controller.announceBoxOrders();
    }
  }

  /**
   * Lets go of what a device holds outside its own row. Whatever deletes a
   * device, on its own or with its account, calls this first.
   */
  async releaseDevice(deviceId: number): Promise<void> {
    await this.withdrawWaiting(deviceId);
    this.presence.forget(deviceId);
    await this.invalidateDeviceController(deviceId);
    await removeDeviceFirmware(this.deps.db, deviceId, this.deps.logger);
  }

  /**
   * A device row carrying its account's switch, which is the only form in which
   * reachability can be judged. Anything that asks `isDeviceReachable` loads a
   * device through here, so no caller can accidentally judge on half the answer.
   */
  private async loadReachableDevice(
    deviceId: number,
  ): Promise<(Device & { account_enabled: number }) | undefined> {
    return this.deps.db
      .selectFrom('device')
      .innerJoin(
        'provider_account',
        'device.provider_account_id',
        'provider_account.id',
      )
      .selectAll('device')
      .select('provider_account.enabled as account_enabled')
      .where('device.id', '=', deviceId)
      .executeTakeFirst();
  }

  /**
   * Make the running process match what the device row now says, after a patch
   * that may have moved either the config or the enable switch.
   * `pointsElsewhere` says the row now stands for other hardware.
   */
  async reconcileDeviceController(
    deviceId: number,
    { pointsElsewhere = false }: { pointsElsewhere?: boolean } = {},
  ): Promise<void> {
    const row = await this.loadReachableDevice(deviceId);
    // While the old controller still knows the old hardware's address.
    if (pointsElsewhere || !row?.enabled) await this.withdrawWaiting(deviceId);
    // Unconditional: the config may have changed while the device stayed on.
    await this.invalidateDeviceController(deviceId);
    // After the old controller, which stores its last contact as it goes.
    if (pointsElsewhere) await this.presence.clearLastContact(deviceId);

    const device = await this.loadReachableDevice(deviceId);
    if (!device) return;

    if (isDeviceReachable(device)) {
      // Both before instantiating: reconnecting reports online, and that
      // transition is real news the user should see — and it must land after
      // the switch event, which a provider whose connect reports online
      // synchronously would otherwise tie on the same millisecond.
      await recordEnablementTransition(this.deps, deviceId, device, 'device');
      await this.presence.resume(deviceId);
      this.instantiateDeviceController(device);
    } else {
      this.presence.forget(deviceId);
      await recordEnablementTransition(this.deps, deviceId, device, 'device');
    }
  }

  /**
   * The gate that makes "disabled" mean disabled: for a provider like ESPHome
   * instantiating *is* connecting, and `mapDevice` instantiates for every row
   * it maps, so evicting a controller is never enough. A disabled account
   * needs no check here — its entry has no manager mounted.
   */
  instantiateDeviceController(device: Device): DeviceController | undefined {
    if (!device.enabled) {
      return undefined;
    }

    const manager = this.getAccountManager(device.provider_account_id);
    if (!manager) {
      return undefined;
    }
    return manager.instantiateDeviceController(device);
  }

  async instantiateController(
    deviceId: number,
  ): Promise<DeviceController | undefined> {
    const resolved = await this.resolveLiveController(deviceId);
    return resolved.ok ? resolved.controller : undefined;
  }

  /**
   * Like `instantiateController`, but says why it failed, so a route can tell
   * "you switched this off" apart from "this is broken".
   */
  async resolveLiveController(deviceId: number): Promise<LiveControllerResult> {
    const device = await this.loadReachableDevice(deviceId);

    if (!device) return { ok: false, reason: 'missing' };
    if (!isDeviceReachable(device)) return { ok: false, reason: 'disabled' };

    const controller = this.instantiateDeviceController(device);
    return controller
      ? { ok: true, controller }
      : { ok: false, reason: 'unavailable' };
  }

  /**
   * A broker account takes messages until it has stopped, and one that arrives
   * with nobody listening is acknowledged and gone. So the accounts that listen
   * for visits stop after the accounts that lend a broker, or after a bounded
   * wait for them; every other account stops at once.
   */
  async shutdown() {
    const listeners: AccountEntry[] = [];
    const others: AccountEntry[] = [];
    for (const entry of this.accounts.values()) {
      const { providerName } = entry;
      const listens =
        providerName !== undefined && this.listensForVisits(providerName);
      (listens ? listeners : others).push(entry);
    }
    const brokers = others.filter((entry) => entry.manager?.mqttTransport);

    // `stop` never throws: a manager's own shutdown error is logged inside.
    const stopping = new Map(others.map((entry) => [entry, entry.stop()]));
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all(brokers.map((entry) => stopping.get(entry))),
      new Promise((resolve) => {
        timer = setTimeout(resolve, BROKER_STOP_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    await Promise.all([
      ...stopping.values(),
      ...listeners.map((entry) => entry.stop()),
    ]);
  }
}
