import type { Queryable } from '../db/pool.ts';

// Migration 0036: a database marked 'pilot' or 'production' (set once, never changed). Unmarked databases are local
// development or automated-test databases.
export type DatabaseEnvironment = 'pilot' | 'production' | null;

export async function databaseEnvironment(db: Queryable): Promise<DatabaseEnvironment> {
  const exists = await db.query<{ ok: boolean }>(`SELECT to_regclass('public.deployment_environment') IS NOT NULL AS ok`);
  if (!exists.rows[0]?.ok) return null;
  const { rows } = await db.query<{ environment: 'pilot' | 'production' }>('SELECT environment FROM deployment_environment');
  return rows[0]?.environment ?? null;
}

/** Why this server must not run on this database, or null when the pairing is allowed. */
export function environmentProblem(serverEnv: 'development' | 'test' | 'production', dbEnv: DatabaseEnvironment): string | null {
  if (serverEnv === 'production') {
    return dbEnv === 'production' ? null
      : `a production server needs a database marked 'production'; this database is ${dbEnv ? `marked '${dbEnv}'` : 'not marked'}`;
  }
  return dbEnv === 'production' ? `a ${serverEnv} server must never use the database marked 'production'` : null;
}

/** Called once at start-up, before the server accepts any request. */
export async function assertDatabaseEnvironment(db: Queryable, serverEnv: 'development' | 'test' | 'production'): Promise<void> {
  const problem = environmentProblem(serverEnv, await databaseEnvironment(db));
  if (problem) throw new Error(`Refusing to start: ${problem}.`);
}

/** Synthetic-data tools (development seeding, test accounts, UAT passwords) never touch the production database. */
export async function refuseProductionDatabase(db: Queryable, what: string): Promise<void> {
  if ((await databaseEnvironment(db)) === 'production') throw new Error(`Refusing ${what}: this database is marked 'production'.`);
}
