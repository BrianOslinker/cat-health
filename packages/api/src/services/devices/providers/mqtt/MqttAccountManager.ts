import mqtt, { type MqttClient } from 'mqtt';
import {
  isValidMqttNode,
  MqttLitterboxConfigSchema,
  MqttRuntimeStateSchema,
  parseWithSchema,
  type DeviceType,
  type MqttAccountConfig,
  type MqttRuntimeState,
} from 'shared';
import type {
  AccountManager,
  Device,
  DeviceCommands,
  DeviceController,
  DiscoveredDevice,
  MqttPublishOptions,
  MqttTransport,
  ProviderAccount,
  AccountDeps,
} from '../../types.ts';
import {
  buildMqttClientOptions,
  describeMqttConnectError,
  endClient,
  hubAvailabilityTopic,
  hubCatchUpTopic,
  hubTopicRoot,
  isMqttCredentialsRefusal,
  mintMqttClientId,
  MQTT_AVAILABILITY_OFFLINE,
  MQTT_AVAILABILITY_ONLINE,
  parseMqttAccountConfig,
  topicPrefixOf,
} from './mqttConnection.ts';
import type { MqttMessageEvent, RecordChangedEvent } from '../../EventBus.ts';
import {
  commandTopicsUnder,
  parseMqttCommand,
  type MqttCommand,
} from './mqttCommands.ts';
import { HeldCommandGate } from './HeldCommandGate.ts';
import { HeardBoxes } from './heardBoxes.ts';
import {
  ConnectedLitterboxController,
  staysConnected,
} from './ConnectedLitterboxController.ts';
import type { MqttBoxController } from './MqttBoxController.ts';
import { MqttLitterboxController } from './MqttLitterboxController.ts';
import { ScaleFaultWatch } from './scaleFault.ts';
import { StayAwake } from './stayAwake.ts';
import { ProviderPermanentError } from '../../providerFailure.ts';

const OFFLINE_ANNOUNCE_TIMEOUT_MS = 1_000;
/** How long after subscribing the retained check-ins may take to arrive. */
const RETAINED_WAIT_MS = 1_000;

/**
 * Owns the one connection to a broker. Ingest, Home Assistant publishing and
 * the diagnostic-blob path all multiplex over it. It subscribes to the
 * account's topic prefix and republishes what devices send on the EventBus as
 * `mqtt.message`, publishes for the app under the prefix's hub node, and
 * carries out the device commands sent there when it accepts them. Its
 * devices are the litter boxes that check in under the prefix.
 */
export class MqttAccountManager implements AccountManager {
  readonly accountId: number;
  private readonly config: MqttAccountConfig;
  private readonly runtime: MqttRuntimeState;
  private readonly deps: AccountDeps;
  private client: MqttClient | null = null;
  /** What the broker or the socket last said, for the close that follows it. */
  private lastFailure: unknown = null;
  private readonly connectedListeners = new Set<() => void>();
  private transport: MqttTransport | undefined;
  private readonly controllers = new Map<number, MqttBoxController>();
  private readonly heardBoxes: HeardBoxes;
  /** What is known of each box's scale, by its node. */
  private readonly scales = new Map<string, ScaleFaultWatch>();
  /** Every box's request to stay up, by its node, whether or not it is registered. */
  private readonly stayAwakes = new Map<string, StayAwake>();
  /** Settles once the broker has had time to replay what it retains. */
  private replayed: Promise<void> = Promise.resolve();

  constructor(account: ProviderAccount, deps: AccountDeps) {
    this.accountId = account.id;
    this.deps = deps;
    const config = parseMqttAccountConfig(account.config);
    if (!config) {
      throw new Error('MQTT account config must include a broker URL');
    }
    this.config = config;
    this.heardBoxes = new HeardBoxes(topicPrefixOf(config));
    this.runtime = {
      ...(parseWithSchema(MqttRuntimeStateSchema, account.runtime_state) ?? {}),
    };
  }

  /**
   * Resolves once the connection is set up, not once the broker answers:
   * a broker that is down at startup must not hold every other account's
   * initialization hostage. Reconnects are off; a closed connection is
   * reported through `deps.health`, whose backoff is the only retry.
   * The controllers come first, because a broker hands over the messages it
   * kept as soon as it accepts the connection.
   */
  async initialize(): Promise<void> {
    const clientId = await this.ensureClientId();
    await this.createControllers();
    const availability = hubAvailabilityTopic(this.config, clientId);
    const ownTopics = `${hubTopicRoot(this.config)}/`;
    const client = mqtt.connect(
      this.config.url,
      buildMqttClientOptions(this.config, clientId, {
        reconnectPeriod: 0,
        // A clean session also drops whatever the broker had kept.
        clean: !this.config.keep_messages,
        will: {
          topic: availability,
          payload: MQTT_AVAILABILITY_OFFLINE,
          qos: 1,
          retain: true,
        },
      }),
    );
    const gate = this.heldCommandGate(clientId);
    let replayDone = () => {};
    this.replayed = new Promise((resolve) => {
      replayDone = resolve;
    });
    client.on('connect', () => {
      this.lastFailure = null;
      this.deps.logger.log(
        `MQTT account ${this.accountId} connected to ${this.config.url}`,
      );
      client.publish(availability, MQTT_AVAILABILITY_ONLINE, {
        qos: 1,
        retain: true,
      });
      for (const listener of this.connectedListeners) listener();
    });
    client.on('error', (error) => {
      this.lastFailure = error;
    });
    client.on('close', () => {
      gate?.close();
      replayDone();
      if (this.client !== client) return;
      const cause = this.lastFailure;
      const reason = cause
        ? describeMqttConnectError(cause)
        : 'Broker closed the connection';
      this.deps.health.fail(
        isMqttCredentialsRefusal(cause)
          ? new ProviderPermanentError(reason, { cause })
          : new Error(reason, { cause }),
      );
    });
    client.on('message', (topic, payload, packet) => {
      // The prefix subscription echoes the app's own publishes back, and
      // commands are the only thing anyone else sends there.
      if (topic.startsWith(ownTopics)) {
        if (gate?.receive(topic, payload)) return;
        // A retained command would run again on every reconnect.
        if (this.config.accept_commands && !packet.retain) {
          void this.runCommand(topic, payload, gate);
        }
        return;
      }
      const event: MqttMessageEvent = {
        accountId: this.accountId,
        topic,
        payload,
        retain: packet.retain,
        ...(gate?.holding ? { held: true } : {}),
      };
      // Before the bus, so a controller made while it runs is handed this too.
      this.heardBoxes.note(event, Date.now());
      this.hearForStayAwake(event);
      this.deps.eventBus.publish('mqtt.message', event);
    });
    // Queued until CONNACK and re-sent by MQTT.js after every reconnect.
    client.subscribe(`${topicPrefixOf(this.config)}/#`, { qos: 1 }, (error) => {
      if (error) {
        this.deps.logger.warn(
          `MQTT account ${this.accountId} could not subscribe: ${error.message}`,
        );
        replayDone();
        return;
      }
      setTimeout(replayDone, RETAINED_WAIT_MS).unref();
      gate?.ask(client);
    });
    this.client = client;
    this.transport = this.lend(client, availability);
  }

  private hearForStayAwake(event: MqttMessageEvent): void {
    const root = `${topicPrefixOf(this.config)}/`;
    if (!event.topic.startsWith(root)) return;
    const [node] = event.topic.slice(root.length).split('/');
    if (isValidMqttNode(node)) this.stayAwakeOf(node).hear(event);
  }

  private stayAwakeOf(node: string): StayAwake {
    const known = this.stayAwakes.get(node);
    if (known) return known;
    const stayAwake = new StayAwake({
      topicRoot: `${topicPrefixOf(this.config)}/${node}`,
      publish: (topic, payload, options) =>
        this.publish(topic, payload, options),
      warn: (message) =>
        this.deps.logger.warn(`MQTT account ${this.accountId}: ${message}`),
    });
    this.stayAwakes.set(node, stayAwake);
    return stayAwake;
  }

  /**
   * A kept session hands over what was sent while the app was off: commands
   * that must not run now, and check-ins that are not new. A clean session
   * holds none, so it needs no gate.
   */
  private heldCommandGate(clientId: string): HeldCommandGate | undefined {
    if (!this.config.keep_messages) return;
    return new HeldCommandGate(
      hubCatchUpTopic(this.config, clientId),
      this.accountId,
      this.deps.logger,
      this.config.accept_commands === true && this.deps.controls !== undefined,
    );
  }

  /** The connection as a borrower sees it; it reads as down once replaced. */
  private lend(client: MqttClient, availability: string): MqttTransport {
    const isCurrent = () => this.client === client && client.connected;
    return {
      topicPrefix: topicPrefixOf(this.config),
      topicRoot: hubTopicRoot(this.config),
      availability: {
        topic: availability,
        online: MQTT_AVAILABILITY_ONLINE,
        offline: MQTT_AVAILABILITY_OFFLINE,
      },
      get connected() {
        return isCurrent();
      },
      publish: (topic, payload, options) =>
        this.publish(topic, payload, options),
      onConnected: (listener) => this.onConnected(listener),
      ...(this.config.accept_commands && this.deps.controls
        ? { commands: commandTopicsUnder(hubTopicRoot(this.config)) }
        : {}),
    };
  }

  /**
   * Carries out one command through `DeviceControl`, which validates it
   * against the device's controls. Nothing answers on the broker: the
   * device's published state is the answer.
   */
  private async runCommand(
    topic: string,
    payload: Buffer,
    gate: HeldCommandGate | undefined,
  ): Promise<void> {
    const { controls, logger, eventBus } = this.deps;
    const command = parseMqttCommand(hubTopicRoot(this.config), topic, payload);
    if (command === null || !controls) return;
    if (typeof command === 'string') {
      logger.warn(`MQTT account ${this.accountId}: ${command}`);
      return;
    }
    if (gate && !gate.admit()) return;

    const failure = await this.carryOut(controls, command).catch(
      (error: unknown) =>
        error instanceof Error ? error.message : String(error),
    );
    if (failure) {
      logger.warn(
        `MQTT account ${this.accountId}: ${command.key} on device ${command.deviceId} failed: ${failure}`,
      );
      return;
    }
    const changed: RecordChangedEvent = { timestamp: new Date() };
    eventBus.publish('record.changed', changed);
  }

  /** Why the command did not land, or null once the device has it. */
  private async carryOut(
    controls: DeviceCommands,
    command: MqttCommand,
  ): Promise<string | null> {
    const result =
      command.kind === 'setting'
        ? await controls.applySettings(command.deviceId, {
            [command.key]: command.value,
          })
        : await controls.runAction(command.deviceId, command.key, command.args);
    if (!result.ok) {
      return 'message' in result ? result.message : result.reason;
    }
    const settlements =
      command.kind === 'setting' ? Object.values(result.value) : [result.value];
    for (const settlement of settlements) {
      if (settlement.status === 'failed') {
        return settlement.message ?? settlement.reason;
      }
    }
    return null;
  }

  /**
   * The will only speaks for a connection that drops, so a shutdown says
   * `offline` itself before hanging up. The controllers listen until it has.
   */
  async shutdown(): Promise<void> {
    for (const stayAwake of this.stayAwakes.values()) stayAwake.stop();
    await this.disconnect();
    for (const controller of this.controllers.values()) {
      await controller.disconnect();
    }
    this.controllers.clear();
  }

  private async disconnect(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.connectedListeners.clear();
    if (!client) return;
    const availability = this.transport?.availability.topic;
    if (client.connected && availability) {
      await this.announceOffline(client, availability);
    }
    await endClient(client);
  }

  /**
   * Waits for the broker's acknowledgement, because the forced close that
   * follows drops whatever is still in the socket. Bounded: a broker that has
   * stopped answering sends the will instead.
   */
  private async announceOffline(
    client: MqttClient,
    availability: string,
  ): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const gaveUp = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, OFFLINE_ANNOUNCE_TIMEOUT_MS);
    });
    const acknowledged = client
      .publishAsync(availability, MQTT_AVAILABILITY_OFFLINE, {
        qos: 1,
        retain: true,
      })
      .then(
        () => undefined,
        () => undefined,
      );
    await Promise.race([acknowledged, gaveUp]);
    clearTimeout(timer);
  }

  mqttTransport(): MqttTransport | undefined {
    return this.transport;
  }

  /** Rejects while the broker is not connected; nothing is queued for later. */
  async publish(
    topic: string,
    payload: string | Buffer,
    options: MqttPublishOptions = {},
  ): Promise<void> {
    const client = this.client;
    if (!client?.connected) {
      throw new Error(`MQTT account ${this.accountId} is not connected`);
    }
    await client.publishAsync(topic, payload, {
      qos: options.qos ?? 0,
      retain: options.retain ?? false,
    });
  }

  onConnected(listener: () => void): () => void {
    this.connectedListeners.add(listener);
    if (this.client?.connected) listener();
    return () => {
      this.connectedListeners.delete(listener);
    };
  }

  /** The user's fixed id when they set one; otherwise the one minted for this account. */
  private async ensureClientId(): Promise<string> {
    if (this.config.client_id) return this.config.client_id;
    if (this.runtime.client_id) return this.runtime.client_id;

    this.runtime.client_id = mintMqttClientId('cat-health');
    await this.deps.db
      .updateTable('provider_account')
      .set({ runtime_state: { ...this.runtime } })
      .where('id', '=', this.accountId)
      .execute();
    return this.runtime.client_id;
  }

  private async createControllers(): Promise<void> {
    const devices = await this.deps.db
      .selectFrom('device')
      .selectAll()
      .where('provider_account_id', '=', this.accountId)
      .where('enabled', '=', 1)
      .execute();
    for (const device of devices) {
      try {
        this.instantiateDeviceController(device);
      } catch (error) {
        this.deps.logger.error(
          `MQTT account ${this.accountId}: device ${device.id} could not be loaded:`,
          error,
        );
      }
    }
  }

  async discoverDevices(): Promise<DiscoveredDevice[]> {
    await this.replayed;
    return this.heardBoxes.litterboxes().map((node) => ({
      externalId: node,
      name: node,
      type: 'litterbox',
      config: {
        node,
        ...(this.heardBoxes.get(node)?.checkIn?.checkIn.power === 'mains'
          ? { power: 'mains' }
          : {}),
      },
    }));
  }

  instantiateDeviceController(device: Device): DeviceController {
    const existing = this.controllers.get(device.id);
    if (existing) return existing;

    if (device.type !== 'litterbox') {
      throw new Error(
        `Unsupported device type for MQTT provider: ${device.type}`,
      );
    }
    const controller = this.createBoxController(device);
    this.controllers.set(device.id, controller);
    controller.connect().catch((error) => {
      this.deps.logger.error(
        `MQTT account ${this.accountId}: device ${device.id} failed to start:`,
        error,
      );
    });
    return controller;
  }

  private createBoxController(device: Device): MqttBoxController {
    const node = boxNodeOf(device.config);
    const options = {
      topicRoot: `${topicPrefixOf(this.config)}/${node}`,
      heard: this.heardBoxes.get(node),
      broker: this,
    };
    if (staysConnected(device)) {
      return new ConnectedLitterboxController(device, this.deps, options);
    }
    const scale = this.scales.get(node) ?? new ScaleFaultWatch();
    this.scales.set(node, scale);
    return new MqttLitterboxController(device, this.deps, {
      ...options,
      scale,
      stayAwake: this.stayAwakeOf(node),
    });
  }

  runningController(deviceId: number): DeviceController | undefined {
    return this.controllers.get(deviceId);
  }

  async invalidateDeviceController(deviceId: number): Promise<void> {
    const controller = this.controllers.get(deviceId);
    if (!controller) return;
    this.controllers.delete(deviceId);
    await controller.disconnect();
  }

  async validateDeviceConfig({
    config,
  }: {
    type: DeviceType;
    config: unknown;
  }): Promise<void> {
    boxNodeOf(config);
  }
}

/** The topic level a registered box publishes on; throws without a usable one. */
function boxNodeOf(config: unknown): string {
  const node = parseWithSchema(MqttLitterboxConfigSchema, config)?.node;
  if (node === undefined || !isValidMqttNode(node)) {
    throw new Error('Device config must name the MQTT node of the box');
  }
  return node;
}
