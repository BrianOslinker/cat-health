import { Kysely, sql } from 'kysely';

/**
 * The last order of each kind for a litter box that sleeps, which goes with the
 * device. Created `IF NOT EXISTS`, so a second run changes nothing.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS box_order (
      device_id integer NOT NULL REFERENCES device (id) ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('settings', 'clean')),
      order_id text NOT NULL,
      payload text NOT NULL,
      state text NOT NULL CHECK (
        state IN ('waiting', 'applied', 'refused', 'changed')
      ),
      asked_at integer NOT NULL,
      answered_at integer,
      PRIMARY KEY (device_id, kind)
    )
  `.execute(db);
}

/** Orders the box has not read are lost. */
export async function down<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DROP TABLE IF EXISTS box_order`.execute(db);
}
