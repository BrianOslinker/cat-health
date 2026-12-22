import { Kysely, sql } from 'kysely';

/**
 * The user's rules for judging litter box visits: one row per box and one per
 * pet, kept outside the device's config. A row is JSON and goes with its box or
 * pet; no row means the defaults. Both tables are created `IF NOT EXISTS`, so a
 * second run changes nothing.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS litterbox_box_rules (
      device_id integer PRIMARY KEY REFERENCES device (id) ON DELETE CASCADE,
      rules text NOT NULL
    )
  `.execute(db);
  await sql`
    CREATE TABLE IF NOT EXISTS litterbox_pet_rules (
      pet_id integer PRIMARY KEY REFERENCES pet (id) ON DELETE CASCADE,
      rules text NOT NULL
    )
  `.execute(db);
}

export async function down<DB>(db: Kysely<DB>): Promise<void> {
  await sql`DROP TABLE IF EXISTS litterbox_pet_rules`.execute(db);
  await sql`DROP TABLE IF EXISTS litterbox_box_rules`.execute(db);
}
