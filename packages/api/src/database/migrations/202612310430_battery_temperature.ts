import { Kysely, sql } from 'kysely';

async function hasTemperature<DB>(db: Kysely<DB>): Promise<boolean> {
  const { rows } = await sql`
    SELECT name FROM pragma_table_info('battery_reading') WHERE name = 'chip_temp_c'
  `.execute(db);
  return rows.length > 0;
}

/**
 * How warm the box's chip was at a check-in. Empty for the rows from before.
 * Both ways can be run again after stopping halfway.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  if (await hasTemperature(db)) return;
  await sql`ALTER TABLE battery_reading ADD COLUMN chip_temp_c real`.execute(
    db,
  );
}

/** Only the saved temperatures are lost. */
export async function down<DB>(db: Kysely<DB>): Promise<void> {
  if (!(await hasTemperature(db))) return;
  await sql`ALTER TABLE battery_reading DROP COLUMN chip_temp_c`.execute(db);
}
