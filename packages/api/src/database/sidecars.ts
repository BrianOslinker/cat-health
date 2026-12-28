/**
 * The files SQLite may leave beside a database when its process is killed. It
 * applies them to whatever database it finds under that name next.
 */
export const databaseSidecars = (dbPath: string): string[] =>
  ['-journal', '-wal', '-shm'].map((suffix) => dbPath + suffix);
