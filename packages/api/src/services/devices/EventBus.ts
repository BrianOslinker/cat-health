import { EventEmitter } from 'events';
import type { BoxCheckIn, EventType } from 'shared';

export interface ActivityStartEvent {
  deviceId: number;
  timestamp: Date;
}

export interface ActivityEndEvent {
  deviceId: number;
  timestamp: Date;
}

export interface DeviceEvent {
  deviceId: number;
  eventId: number;
  type: EventType;
  data: unknown;
  timestamp: Date;
}

export interface DeviceMediaReadyEvent {
  deviceId: number;
  eventId: number;
  type: string;
  timestamp: Date;
  mediaReady: true;
  linkedMediaIds?: number[];
}

/**
 * One message received on an `mqtt` account's topic prefix, published as
 * `mqtt.message`. Consumers filter by topic; nothing about the sender is
 * resolved here, so a controller waiting on a device's topic and a discovery
 * scan can share the subscription without knowing about each other.
 */
export interface MqttMessageEvent {
  accountId: number;
  topic: string;
  payload: Buffer;
  retain: boolean;
  /** Possibly kept by the broker since before this connection, though not retained. */
  held?: boolean;
}

/**
 * A battery box's newest check-in, published as `box.checkin`. The same one
 * comes again whenever the broker replays it or the device is reloaded.
 */
export interface BoxCheckInEvent {
  deviceId: number;
  checkIn: BoxCheckIn;
}

/**
 * A write made through the API has succeeded, published as `record.changed`.
 * It says nothing about what changed: whoever mirrors the household elsewhere
 * rebuilds what it sends and compares.
 */
export interface RecordChangedEvent {
  timestamp: Date;
}

export class EventBus extends EventEmitter {
  publish(topic: string, event: unknown) {
    this.emit(topic, event);
  }

  subscribe<T = unknown>(topic: string, handler: (event: T) => void) {
    this.on(topic, handler);
  }

  unsubscribe<T = unknown>(topic: string, handler: (event: T) => void) {
    this.off(topic, handler);
  }
}
