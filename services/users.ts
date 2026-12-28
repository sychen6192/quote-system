import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { normalizeEmail, type UserRole } from "@/lib/auth/accounts";
import { userNameKey } from "@/lib/schemas/user";
import type { DbExecutor } from "./events";

const HOUR = 60 * 60 * 1000;
/** A new colleague may take a few days; a forgotten password is wanted now. */
export const INVITE_TTL_MS = 7 * 24 * HOUR;
export const RESET_TTL_MS = 24 * HOUR;

export type UserListItem = {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  /** has not chosen a password yet */
  invited: boolean;
  lastSignInAt: string | null;
};

export async function listUsers(): Promise<UserListItem[]> {
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      active: users.active,
      invited: sql<boolean>`${users.passwordHash} is null`,
      lastSignInAt: users.lastSignInAt,
    })
    .from(users)
    .orderBy(desc(users.active), asc(users.role), asc(sql`lower(${users.name})`), asc(users.id));
  return rows.map((row) => ({ ...row, lastSignInAt: row.lastSignInAt?.toISOString() ?? null }));
}

/**
 * Whether another account has this name, or one that looks like it. The
 * activity log knows people by their names, so nobody may take a colleague's.
 */
export async function isNameTaken(tx: DbExecutor, name: string, ownId?: number): Promise<boolean> {
  const rows = await tx.select({ id: users.id, name: users.name }).from(users);
  const key = userNameKey(name);
  return rows.some((row) => row.id !== ownId && userNameKey(row.name) === key);
}

/** Everything a sign-in needs; inactive users are not found. */
export async function findUserForSignIn(email: string) {
  if (email.includes("\u0000")) return null; // not text Postgres accepts
  const [row] = await db
    .select({ id: users.id, passwordHash: users.passwordHash, sessionVersion: users.sessionVersion })
    .from(users)
    .where(and(eq(users.email, normalizeEmail(email)), eq(users.active, true)))
    .limit(1);
  return row ?? null;
}

export async function recordSignIn(id: number): Promise<void> {
  await db.update(users).set({ lastSignInAt: new Date() }).where(eq(users.id, id));
}

// --- one-time links for choosing a password ---------------------------------

const LINK_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

/** Only the hash is stored: a database dump holds no usable link. */
function linkTokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newLinkToken(ttlMs: number) {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    columns: { linkTokenHash: linkTokenHash(token), linkExpiresAt: new Date(Date.now() + ttlMs) },
  };
}

function linkCondition(token: string) {
  return and(
    eq(users.linkTokenHash, linkTokenHash(token)),
    gt(users.linkExpiresAt, new Date()),
    eq(users.active, true)
  );
}

/** Whose link this is, while it can still be used. */
export async function findUserByLink(token: string) {
  if (!LINK_TOKEN_RE.test(token)) return null;
  const [row] = await db
    .select({ name: users.name, email: users.email, invited: sql<boolean>`${users.passwordHash} is null` })
    .from(users)
    .where(linkCondition(token))
    .limit(1);
  return row ?? null;
}

/** Uses up the link: sets the password and signs every other device out. */
export async function choosePassword(token: string, passwordHash: string) {
  if (!LINK_TOKEN_RE.test(token)) return null;
  const now = new Date();
  const [row] = await db
    .update(users)
    .set({
      passwordHash,
      linkTokenHash: null,
      linkExpiresAt: null,
      sessionVersion: sql`${users.sessionVersion} + 1`,
      lastSignInAt: now,
      updatedAt: now,
    })
    .where(linkCondition(token))
    .returning({ id: users.id, sessionVersion: users.sessionVersion });
  return row ?? null;
}

/**
 * Locks the administrators who can sign in, so two requests cannot each
 * remove "the other" last one. Call inside a transaction.
 */
export async function lockActiveAdmins(tx: DbExecutor): Promise<number[]> {
  const rows = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.active, true), isNotNull(users.passwordHash)))
    .orderBy(asc(users.id))
    .for("update");
  return rows.map((row) => row.id);
}
