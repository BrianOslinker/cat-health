import type { EventDataDTO, GetEventDTO, GetEventListItemDTO } from 'shared';

import type { Event } from '../../database/types/EventTable.ts';
import type { EventData } from '../../domain/events.ts';
import { attentionReasons } from '../../services/events/eventAttention.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';

/**
 * Domain ↔ wire mapping for the event `data` payload.
 *
 * Identity functions today — deliberately cast-free, so they compile only
 * while the domain and DTO shapes stay mutually assignable. The day one of
 * them errors, the shapes have diverged: replace the identity for the
 * diverged variant with an explicit per-variant mapper (built as an object
 * literal, so excess-property checks flag field drift).
 */

export function eventDataToDto(data: EventData): EventDataDTO {
  return data;
}

export function eventDataFromDto(data: EventDataDTO): EventData {
  return data;
}

/**
 * The `data` a person's write may store, `stored` being null for a new event.
 * The marks of an uncertain time, of a trace too light for a cat and of a deleted
 * weight, and the record of the rules behind a verdict, are the server's, so a client's copy of
 * any is ignored (body coercion turns the record's nulls into 0). The record and
 * the mark of a brief still spell go once a person changes the type those rules
 * reached; the other marks stay with the event.
 */
export function withServerFields(
  incoming: EventData,
  stored: EventData | null,
): EventData {
  if (
    incoming.type !== 'litterbox_use' &&
    incoming.type !== 'litterbox_maintenance'
  ) {
    return incoming;
  }
  const data = { ...incoming };
  delete data.time_uncertain;
  if (stored && 'time_uncertain' in stored) {
    data.time_uncertain = stored.time_uncertain;
  }
  if (data.type !== 'litterbox_use') return data;
  delete data.below_cat_weight;
  if (stored?.type === 'litterbox_use' && stored.below_cat_weight) {
    data.below_cat_weight = true;
  }
  delete data.cat_weight_removed;
  if (stored?.type === 'litterbox_use' && stored.cat_weight_removed) {
    data.cat_weight_removed = true;
  }
  delete data.analysis;
  delete data.brief_still;
  if (
    stored?.type === 'litterbox_use' &&
    stored.elimination_type === data.elimination_type
  ) {
    if (stored.analysis) data.analysis = stored.analysis;
    if (stored.brief_still) data.brief_still = true;
  }
  return data;
}

/**
 * The columns a list item is built from. `serializeEventListRow` takes a row of
 * exactly these, so reading one the list does not select fails to compile.
 */
export const EVENT_LIST_COLUMNS = [
  'id',
  'parent_event_id',
  'pet_id',
  'caused_by',
  'attributed_by',
  'device_id',
  'timestamp',
  'timestamp_precision',
  'recorded_at',
  'data',
  'human_reviewed',
  'note',
  'note_updated_at',
] as const satisfies readonly (keyof Event)[];

type EventListRow = Pick<Event, (typeof EVENT_LIST_COLUMNS)[number]>;

/** A list row plus the sensor blob, which only detail and mutation responses carry. */
type EventRow = EventListRow & Pick<Event, 'raw_data'>;

/**
 * DB row → list-item wire DTO; `null` when the stored `data` blob fails the
 * storage contract. Lists leave out the sensor blob; detail views fetch
 * GET /events/:id for it.
 */
export function serializeEventListRow(
  row: EventListRow,
): GetEventListItemDTO | null {
  const data = parseStoredEventData(row.data);
  if (!data) return null;

  return {
    id: row.id,
    parent_event_id: row.parent_event_id,
    pet_id: row.pet_id,
    caused_by: row.caused_by,
    attributed_by: row.attributed_by,
    device_id: row.device_id,
    timestamp: row.timestamp.toISOString(),
    timestamp_precision: row.timestamp_precision,
    recorded_at: row.recorded_at?.toISOString() ?? null,
    data: eventDataToDto(data),
    human_reviewed: row.human_reviewed,
    attention: attentionReasons(row),
    note: row.note,
    note_updated_at: row.note_updated_at?.toISOString() ?? null,
  };
}

/** DB row → full wire DTO (detail/mutation responses); `null` when the stored `data` blob fails the storage contract. */
export function serializeEventRow(row: EventRow): GetEventDTO | null {
  const base = serializeEventListRow(row);
  if (!base) return null;

  return {
    ...base,
    raw_data: row.raw_data ? Array.from(row.raw_data) : null,
  };
}

/** For rows the server just wrote or that must exist intact — corrupt data is a 500, not a skip. */
export function requireSerializedEventRow(row: EventRow): GetEventDTO {
  const serialized = serializeEventRow(row);
  if (!serialized) {
    throw new Error(`Invalid event data for event ${row.id}`);
  }
  return serialized;
}
