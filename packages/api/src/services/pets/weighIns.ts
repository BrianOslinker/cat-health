import { subDays } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import type { Kysely } from 'kysely';
import type { WeighInDTO } from 'shared';

import type { Database } from '../../database/index.ts';
import { parseStoredEventData } from '../../database/types/storedEventData.ts';

/** A pet's weigh-ins, newest first, each with the box that took it. */
export async function loadPetWeighIns(
  db: Kysely<Database>,
  petId: number,
  { days, timezone }: { days: number | undefined; timezone: string },
): Promise<WeighInDTO[]> {
  let query = db
    .selectFrom('event')
    .leftJoin('device', 'device.id', 'event.device_id')
    .select([
      'event.timestamp',
      'event.data',
      'event.device_id',
      'device.name as device_name',
    ])
    .where('event.pet_id', '=', petId)
    .where('event.type', '=', 'weight_measurement')
    .orderBy('event.timestamp', 'desc');
  if (days !== undefined) {
    query = query.where('event.timestamp', '>=', subDays(new Date(), days));
  }

  const rows = await query.execute();
  return rows.flatMap((row) => {
    const data = parseStoredEventData(row.data);
    if (data?.type !== 'weight_measurement') return [];
    return [
      {
        date: formatInTimeZone(row.timestamp, timezone, 'yyyy-MM-dd'),
        timestamp: row.timestamp.toISOString(),
        weight_g: data.weight,
        device_id: row.device_id,
        device_name: row.device_name,
      },
    ];
  });
}
