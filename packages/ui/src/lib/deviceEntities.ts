import type { EntityDTO, GetDeviceResponseDTO } from 'shared';

export interface DeviceEntities {
  entities?: EntityDTO[];
  /** Readings newer than the ones on the entities, by entity id. */
  sensors?: Record<string, unknown>;
}

/** The entities a device's provider reports, with their latest readings. */
export function deviceEntities(device: GetDeviceResponseDTO): DeviceEntities {
  const state = device.state as Record<string, unknown> | undefined;
  return {
    entities: state?.entities as EntityDTO[] | undefined,
    sensors: state?.sensors as Record<string, unknown> | undefined,
  };
}

export function mergeEntityValue(
  entity: EntityDTO,
  sensors: Record<string, unknown> | undefined,
): unknown {
  if (sensors && entity.id in sensors) {
    return sensors[entity.id];
  }
  return entity.value;
}

/** The latest reading of the entity with this name, or null without one. */
export function readingNamed(
  { entities = [], sensors }: DeviceEntities,
  name: string,
): unknown {
  const entity = entities.find((candidate) => candidate.name === name);
  return entity ? (mergeEntityValue(entity, sensors) ?? null) : null;
}
