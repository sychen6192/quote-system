// The address of a quote's customer page is /<locale>/q/<token>. A token is a
// random key, kept in quote_links, followed by its signature under
// AUTH_SECRET, so a copy of the database alone opens nobody's quote.
import "server-only";
import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { authSecretSet, cleanEnv } from "@/lib/auth/session";

type Env = Record<string, string | undefined>;

// Whole multiples of 3 bytes: every token has exactly one spelling in base64url.
const KEY_BYTES = 12;
const SIGNATURE_BYTES = 15;
const TOKEN_RE = /^([A-Za-z0-9_-]{16})([A-Za-z0-9_-]{20})$/;

/**
 * Without AUTH_SECRET there are no links. The session key can be derived from
 * APP_PASSWORD instead, but a link goes to outsiders, who could then guess at
 * the password offline.
 */
export const canShare = authSecretSet;

function signatureOf(key: string, env: Env): Buffer {
  if (!authSecretSet(env)) throw new Error("AUTH_SECRET is not set");
  const secret = Buffer.from(hkdfSync("sha256", cleanEnv(env.AUTH_SECRET), "", "quote-system/share-link/v1", 32));
  return createHmac("sha256", secret).update(key).digest().subarray(0, SIGNATURE_BYTES);
}

export function newShareKey(): string {
  return randomBytes(KEY_BYTES).toString("base64url");
}

export function shareToken(key: string, env: Env = process.env): string {
  return key + signatureOf(key, env).toString("base64url");
}

/** The key of a token this install signed, else null. */
export function shareKeyOf(token: string, env: Env = process.env): string | null {
  const [, key, signature] = TOKEN_RE.exec(token) ?? [];
  if (!key || !authSecretSet(env)) return null;
  return timingSafeEqual(Buffer.from(signature, "base64url"), signatureOf(key, env)) ? key : null;
}
