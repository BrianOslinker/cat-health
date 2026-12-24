import {
  MqttLitterboxConfigSchema,
  parseWithSchema,
  type ProviderCapabilities,
} from 'shared';
import type {
  AccountManager,
  DeviceProvider,
  ProviderAccount,
  AccountDeps,
} from '../../types.ts';
import { splitUrlCredentials } from '../../secretConfig.ts';
import { MqttAccountManager } from './MqttAccountManager.ts';
import { parseMqttAccountConfig, probeMqttBroker } from './mqttConnection.ts';

export class MqttProvider implements DeviceProvider {
  readonly name = 'mqtt';
  readonly category = 'service';
  readonly internal = false;
  /** A broker connection first; the devices it owns are litter boxes that sleep. */
  readonly capabilities: ProviderCapabilities = {
    supports_discovery: true,
    supported_device_types: ['litterbox'],
    supports_visit_rules: true,
    supports_firmware: true,
    supports_stay_awake: true,
    offers_mqtt_transport: true,
  };
  /** A broker on the LAN: come back quickly, and nobody upstream to spare. */
  readonly retryPolicy = { baseMs: 5_000, maxMs: 60_000 };

  createAccountManager(
    account: ProviderAccount,
    deps: AccountDeps,
  ): AccountManager {
    return new MqttAccountManager(account, deps);
  }

  validateAccountConfig(config: unknown): boolean {
    return parseMqttAccountConfig(config) !== undefined;
  }

  /** Discovery marks a node as added by this, and it is unique per account. */
  externalIdFor(config: unknown): string | undefined {
    return parseWithSchema(MqttLitterboxConfigSchema, config)?.node;
  }

  /** The node is the box; every other key only describes it. */
  pointsElsewhere({
    previousConfig,
    nextConfig,
  }: {
    previousConfig: unknown;
    nextConfig: unknown;
  }): boolean {
    const [previous, next] = [previousConfig, nextConfig].map(
      (config) => parseWithSchema(MqttLitterboxConfigSchema, config)?.node,
    );
    return previous !== next;
  }

  /**
   * The broker URL without the credentials written into it, which become the
   * account's username and password. They replace the fields because the MQTT
   * client lets a URL's credentials win over its options.
   */
  normalizeAccountConfig(
    config: Record<string, unknown>,
  ): Record<string, unknown> {
    if (typeof config.url !== 'string') return config;
    const credentials = splitUrlCredentials(config.url);
    if (!credentials) return config;
    return {
      ...config,
      url: credentials.url,
      ...(credentials.username ? { username: credentials.username } : {}),
      ...(credentials.password ? { password: credentials.password } : {}),
    };
  }

  async probeAccountConfig(config: unknown): Promise<void> {
    const parsed = parseMqttAccountConfig(config);
    if (!parsed) {
      throw new Error('MQTT account config must include a broker URL');
    }
    await probeMqttBroker(parsed);
  }
}
