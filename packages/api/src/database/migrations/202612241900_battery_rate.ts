import { Kysely, sql } from 'kysely';

async function hasRate<DB>(db: Kysely<DB>): Promise<boolean> {
  const { rows } = await sql`
    SELECT name FROM pragma_table_info('battery_reading') WHERE name = 'rate'
  `.execute(db);
  return rows.length > 0;
}

/**
 * How fast the fuel gauge took the battery to be charging or draining. Empty
 * for the rows from before. Both ways can be run again after stopping halfway.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  if (await hasRate(db)) return;
  await sql`ALTER TABLE battery_reading ADD COLUMN rate real`.execute(db);
}

/** Only the saved rates are lost. */
export async function down<DB>(db: Kysely<DB>): Promise<void> {
  if (!(await hasRate(db))) return;
  await sql`ALTER TABLE battery_reading DROP COLUMN rate`.execute(db);
}
