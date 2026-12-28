// The credentials the Settings page can save. Kept apart from the other
// settings (their own table, encrypted) because everything in those reaches
// the browser of whoever opens Settings. Client-safe: names and types only.

export const SECRET_NAMES = ["smtpPassword", "resendApiKey"] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

export const MAX_SECRET_LENGTH = 500;

export function isSecretName(value: unknown): value is SecretName {
  return typeof value === "string" && (SECRET_NAMES as readonly string[]).includes(value);
}

/**
 * Where a credential comes from, which is all the browser learns about it:
 * saved in Settings, set in .env, saved but no longer readable (AUTH_SECRET
 * changed since), or not set.
 */
export type SecretState = "db" | "env" | "unreadable" | "none";
