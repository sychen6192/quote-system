import postgres from "postgres";
import { closeDb } from "@/db";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/** Tests against a real, migrated Postgres; skipped unless TEST_DATABASE_URL is set. */
export const describeDb = TEST_DATABASE_URL ? describe : describe.skip;

// These suites empty tables: refuse the app's own database name
// (docker-compose / README default) in case a real DATABASE_URL is pasted in.
if (TEST_DATABASE_URL) {
  const name = decodeURIComponent(new URL(TEST_DATABASE_URL).pathname.replace(/^\//, ""));
  if (name === "quote-system") {
    throw new Error(
      `Refusing to run destructive DB tests against "${name}"; point TEST_DATABASE_URL at a throwaway database.`
    );
  }
}

/**
 * Points the app at the test database for the surrounding describe block.
 * Jest runs files side by side, so suites that empty the same tables take
 * turns: each holds a lock until it is done.
 */
export function useTestDatabase(): void {
  let turn: postgres.Sql | undefined;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    await closeDb();
    turn = postgres(TEST_DATABASE_URL!, { max: 1 });
    await turn`select pg_advisory_lock(hashtext('quote-system tests'))`;
  }, 60_000);

  afterAll(async () => {
    await closeDb();
    await turn?.end();
  });
}
