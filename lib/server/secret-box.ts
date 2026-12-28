// Credentials entered on the Settings page (the SMTP password, a Resend key)
// are stored encrypted, so a database dump alone does not reveal them. The
// key comes from AUTH_SECRET, which lives in .env and not in the database.
import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { cleanEnv } from "@/lib/auth/session";
import type { SecretName } from "@/lib/settings/secrets";

type Env = Record<string, string | undefined>;

const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Without AUTH_SECRET there is nothing to encrypt with: secrets can only come from .env. */
export function canStoreSecrets(env: Env = process.env): boolean {
  return cleanEnv(env.AUTH_SECRET) !== "";
}

function key(env: Env): Buffer {
  const secret = cleanEnv(env.AUTH_SECRET);
  if (secret === "") throw new Error("AUTH_SECRET is not set");
  return Buffer.from(hkdfSync("sha256", secret, "", "quote-system/secret-box/v1", 32));
}

/** AES-256-GCM, `v1.<iv>.<ciphertext+tag>`; the name is authenticated, so a value cannot stand in for another. */
export function sealSecret(name: SecretName, value: string, env: Env = process.env): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key(env), iv);
  cipher.setAAD(Buffer.from(name));
  const sealed = Buffer.concat([cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `${VERSION}.${iv.toString("base64url")}.${sealed.toString("base64url")}`;
}

/** null when it cannot be read: AUTH_SECRET changed or is missing, or the value was tampered with. */
export function openSecret(name: SecretName, stored: string, env: Env = process.env): string | null {
  const [version, iv, sealed, extra] = stored.split(".");
  if (version !== VERSION || !iv || !sealed || extra !== undefined) return null;
  try {
    const data = Buffer.from(sealed, "base64url");
    if (data.length < TAG_BYTES) return null;
    const decipher = createDecipheriv("aes-256-gcm", key(env), Buffer.from(iv, "base64url"), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(data.subarray(data.length - TAG_BYTES));
    return Buffer.concat([
      decipher.update(data.subarray(0, data.length - TAG_BYTES)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}
