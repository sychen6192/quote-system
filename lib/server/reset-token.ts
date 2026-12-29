// The link behind "Forgot password?": whose it is and until when, signed under
// AUTH_SECRET together with what it must still find the same. Nothing is
// stored, so asking for one cannot cancel the link an administrator handed
// out; a new password, another email address, signing out everywhere or being
// deactivated ends it.
import "server-only";
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { authSecretSet, cleanEnv } from "@/lib/auth/session";
import { MAX_DB_ID } from "@/lib/schemas/quote";

type Env = Record<string, string | undefined>;

export type ResetUser = { id: number; email: string; sessionVersion: number };

// Longer than the 43 characters of a stored link (services/users.ts), so one is never taken for the other.
const TOKEN_RE = /^([1-9a-z][0-9a-z]{0,5})-([0-9a-z]{6,7})-([A-Za-z0-9_-]{43})$/;

function signatureOf(user: ResetUser, expires: number, env: Env): string {
  if (!authSecretSet(env)) throw new Error("AUTH_SECRET is not set");
  const key = Buffer.from(hkdfSync("sha256", cleanEnv(env.AUTH_SECRET), "", "quote-system/password-reset/v1", 32));
  return createHmac("sha256", key)
    .update(JSON.stringify([user.id, user.email, user.sessionVersion, expires]))
    .digest("base64url");
}

export function resetToken(user: ResetUser, expiresAt: Date, env: Env = process.env): string {
  const expires = Math.floor(expiresAt.getTime() / 1000);
  return `${user.id.toString(36)}-${expires.toString(36)}-${signatureOf(user, expires, env)}`;
}

/** Whose link it says it is: look the account up, then ask resetTokenValid(). Null for any other kind of link. */
export function resetTokenUserId(token: string): number | null {
  const id = parseInt(TOKEN_RE.exec(token)?.[1] ?? "", 36);
  return id <= MAX_DB_ID ? id : null;
}

/** `user` as the database has them now. */
export function resetTokenValid(
  token: string,
  user: ResetUser,
  nowMs: number = Date.now(),
  env: Env = process.env
): boolean {
  const [, id, expiry, signature] = TOKEN_RE.exec(token) ?? [];
  if (!signature || !authSecretSet(env)) return false;
  const expires = parseInt(expiry, 36);
  if (parseInt(id, 36) !== user.id || expires * 1000 <= nowMs) return false;
  return timingSafeEqual(Buffer.from(signature), Buffer.from(signatureOf(user, expires, env)));
}
