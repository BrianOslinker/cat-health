import { Kysely, sql } from 'kysely';

const COLUMNS = ['base_g', 'warm_g', 'cold_offset_g'];

async function presentColumns<DB>(db: Kysely<DB>): Promise<Set<string>> {
  const { rows } = await sql<{ name: string }>`
    SELECT name FROM pragma_table_info('battery_reading')
  `.execute(db);
  return new Set(rows.map(({ name }) => name));
}

/**
 * Where a battery box's scale stood at each check-in, for following how its
 * level moves while it sleeps. Empty for the rows from before. Both ways can be
 * run again after stopping halfway.
 */
export async function up<DB>(db: Kysely<DB>): Promise<void> {
  const present = await presentColumns(db);
  for (const column of COLUMNS.filter((name) => !present.has(name))) {
    await sql`
      ALTER TABLE battery_reading ADD COLUMN ${sql.ref(column)} real
    `.execute(db);
  }
}

/** Only the saved scale levels are lost. */
export async function down<DB>(db: Kysely<DB>): Promise<void> {
  const present = await presentColumns(db);
  for (const column of COLUMNS.filter((name) => present.has(name))) {
    await sql`
      ALTER TABLE battery_reading DROP COLUMN ${sql.ref(column)}
    `.execute(db);
  }
}
