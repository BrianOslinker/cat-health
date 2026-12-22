import { Kysely, sql } from 'kysely';

/**
 * Firmware files uploaded for a device and the history of sending them. Both go
 * with the device, and a send outlives the file it names. File ids are never
 * reused, as each names a file on disk. Everything is created `IF NOT EXISTS`,
 * so a second run changes nothing.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS device_firmware_file (
      id integer PRIMARY KEY AUTOINCREMENT,
      device_id integer NOT NULL REFERENCES device (id) ON DELETE CASCADE,
      build text NOT NULL,
      built_at text NOT NULL,
      size integer NOT NULL,
      md5 text NOT NULL,
      file_name text NOT NULL,
      uploaded_at integer NOT NULL
    )
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS device_firmware_file_device
    ON device_firmware_file (device_id)
  `.execute(db);
  await sql`
    CREATE TABLE IF NOT EXISTS device_firmware_send (
      id text PRIMARY KEY,
      file_id integer REFERENCES device_firmware_file (id) ON DELETE SET NULL,
      device_id integer NOT NULL REFERENCES device (id) ON DELETE CASCADE,
      build text NOT NULL,
      code text NOT NULL UNIQUE,
      state text NOT NULL CHECK (
        state IN ('waiting', 'installed', 'went_back', 'failed', 'cancelled')
      ),
      reason text,
      sent_at integer NOT NULL,
      finished_at integer
    )
  `.execute(db);
  await sql`
    CREATE INDEX IF NOT EXISTS device_firmware_send_device
    ON device_firmware_send (device_id)
  `.execute(db);
}

export async function down<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DROP TABLE IF EXISTS device_firmware_send`.execute(db);
  await sql`DROP TABLE IF EXISTS device_firmware_file`.execute(db);
}
