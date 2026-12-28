// How people sign in, and who a session belongs to. proxy.ts asks on every
// request, so answers are kept for a few seconds in the process; every change
// made through the app clears them at once (forgetAccounts). No "server-only"
// here: the proxy bundle does not resolve it.
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users, type USER_ROLES } from "@/db/schema";
import { readUserSessionToken, sharedPasswordSet, verifySessionToken } from "./session";

/**
 * - off: no password and no accounts, anyone who reaches the app may use it
 * - password: everyone shares APP_PASSWORD
 * - accounts: people sign in with their own email and password; APP_PASSWORD
 *   no longer opens anything
 */
export type AuthMode = "off" | "password" | "accounts";

export type UserRole = (typeof USER_ROLES)[number];

export type AccountUser = { id: number; name: string; email: string; role: UserRole };

/** Who is asking. Without accounts there is no `user`, and everyone may do everything. */
export type Viewer = { user: AccountUser | null; isAdmin: boolean };

const SHARED: Viewer = { user: null, isAdmin: true };

type SessionRow = AccountUser & { sessionVersion: number };
type Cached<T> = { value: T; until: number };
type Cache = {
  /** whether there are accounts; `value` null as long as the database has never said */
  exist: Cached<boolean | null>;
  /** the question under way, so a burst of requests asks it once */
  asking: Promise<boolean | null> | null;
  users: Map<number, Cached<SessionRow | null>>;
  /** raised by every change, so a query that was under way cannot store an old answer */
  generation: number;
};

export const ACCOUNTS_TTL_MS = 5_000;
const RETRY_MS = 1_000;
const MAX_CACHED_USERS = 500;

const CACHE = Symbol.for("quote-system.accounts");
const store = globalThis as { [CACHE]?: Cache };
const cache = (): Cache =>
  (store[CACHE] ??= { exist: { value: null, until: 0 }, asking: null, users: new Map(), generation: 0 });

/** Call after every change to the users table; `exist` when the change settles whether there are any. */
export function forgetAccounts(exist?: boolean): void {
  const old = cache();
  store[CACHE] = {
    // Kept although expired: the answer to go by if the database is away.
    exist: { value: exist ?? old.exist.value, until: 0 },
    asking: null,
    users: new Map(),
    generation: old.generation + 1,
  };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

async function askWhetherAccountsExist(): Promise<boolean | null> {
  const { exist, generation } = cache();
  let answer: Cached<boolean | null>;
  try {
    const rows = await db.select({ id: users.id }).from(users).limit(1);
    answer = { value: rows.length > 0, until: Date.now() + ACCOUNTS_TTL_MS };
  } catch (error) {
    console.warn("[auth] could not check for user accounts:", error instanceof Error ? error.message : error);
    answer = { value: exist.value, until: Date.now() + RETRY_MS };
  }
  const current = cache();
  if (current.generation === generation) {
    current.exist = answer;
    current.asking = null;
  }
  return answer.value;
}

/** Whether people have their own accounts; null while the database has never answered. */
export async function accountsExist(): Promise<boolean | null> {
  // `next build` renders without a database.
  if (process.env.NEXT_PHASE === "phase-production-build") return false;
  const current = cache();
  if (current.exist.until > Date.now()) return current.exist.value;
  return (current.asking ??= askWhetherAccountsExist());
}

export async function authMode(): Promise<AuthMode> {
  // Not knowing counts as yes: turn people away rather than let everybody in.
  if ((await accountsExist()) ?? true) return "accounts";
  return sharedPasswordSet() ? "password" : "off";
}

/** An active user's row, null when there is none. Throws when the database is away. */
async function activeUser(id: number): Promise<SessionRow | null> {
  const { users: known, generation } = cache();
  const hit = known.get(id);
  if (hit && hit.until > Date.now()) return hit.value;
  const [row] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      active: users.active,
      sessionVersion: users.sessionVersion,
    })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  const value = row?.active
    ? { id: row.id, name: row.name, email: row.email, role: row.role, sessionVersion: row.sessionVersion }
    : null;
  if (cache().generation === generation) {
    if (known.size >= MAX_CACHED_USERS) known.clear();
    known.set(id, { value, until: Date.now() + ACCOUNTS_TTL_MS });
  }
  return value;
}

/** Who a session cookie stands for under `mode`, or null when it is not valid (any more). */
export async function viewerOf(mode: AuthMode, token: string | undefined): Promise<Viewer | null> {
  if (mode === "off") return SHARED;
  if (mode === "password") return (await verifySessionToken(token)) ? SHARED : null;
  const session = await readUserSessionToken(token);
  if (!session) return null;
  const row = await activeUser(session.userId);
  if (!row || row.sessionVersion !== session.version) return null;
  const { id, name, email, role } = row;
  return { user: { id, name, email, role }, isAdmin: role === "admin" };
}
