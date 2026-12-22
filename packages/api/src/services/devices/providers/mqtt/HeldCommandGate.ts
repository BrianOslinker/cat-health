import { randomBytes } from 'node:crypto';
import type { MqttClient } from 'mqtt';

/** How long the token may take before the account says it is still refusing. */
const WARN_AFTER_MS = 30_000;

/**
 * Keeps a connection from running the commands its broker held while the app
 * was off. The connection publishes a random token to itself once it has
 * subscribed, and commands are refused until that comes back, behind whatever
 * was queued. MQTT itself orders delivery only within one topic, so this
 * relies on the broker sending a session's messages from a single queue.
 */
export class HeldCommandGate {
  private readonly topic: string;
  private readonly accountId: number;
  private readonly logger: Console;
  private readonly token = randomBytes(8).toString('hex');
  private passed = false;
  private refused = 0;
  private warning: NodeJS.Timeout | undefined;

  constructor(topic: string, accountId: number, logger: Console) {
    this.topic = topic;
    this.accountId = accountId;
    this.logger = logger;
  }

  ask(client: MqttClient): void {
    this.warning = setTimeout(() => {
      this.logger.warn(
        `MQTT account ${this.accountId}: device commands are refused, the broker has not returned the catch-up message`,
      );
    }, WARN_AFTER_MS);
    client.publish(this.topic, this.token, { qos: 1, retain: false });
  }

  /** Takes a message on the token's topic; false for any other. */
  receive(topic: string, payload: Buffer): boolean {
    if (topic !== this.topic) return false;
    if (!this.passed && payload.toString() === this.token) {
      this.passed = true;
      this.close();
      if (this.refused > 0) {
        this.logger.log(
          `MQTT account ${this.accountId}: dropped ${this.refused} device command(s) held while the app was off`,
        );
      }
    }
    return true;
  }

  /** Whether a command may run now; one that may not is counted. */
  admit(): boolean {
    if (!this.passed) this.refused += 1;
    return this.passed;
  }

  close(): void {
    clearTimeout(this.warning);
  }
}
