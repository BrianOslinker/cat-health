import { Kysely, sql } from 'kysely';

/**
 * What a battery box said of its battery at each check-in, with the wake totals
 * that help explain a fast drain. A check-in delivered twice is one row. The
 * rows go with their device, and are kept for good: a few dozen a day.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS battery_reading (
      device_id integer NOT NULL REFERENCES device (id) ON DELETE CASCADE,
      at integer NOT NULL,
      volts real NOT NULL,
      percent real,
      heartbeat_s integer NOT NULL,
      checks integer,
      visit_wakes integer,
      false_wakes integer,
      awake_s integer,
      PRIMARY KEY (device_id, at)
    ) WITHOUT ROWID
  `.execute(db);
}

export async function down<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DROP TABLE IF EXISTS battery_reading`.execute(db);
}
