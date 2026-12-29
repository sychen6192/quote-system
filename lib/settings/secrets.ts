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
 * A mail password is kept together with the server it was entered for, and
 * only ever sent to that one. Otherwise whoever may change the settings could
 * read it by pointing the app at a mail server of their own.
 */
export type MailPassword = { host: string; password: string };

export function isSameMailServer(a: string, b: string): boolean {
  const [host, other] = [a, b].map((value) => value.trim().toLowerCase());
  return host !== "" && host === other;
}

/** "" when there is none for that server. */
export function passwordFor(host: string, saved: MailPassword | null | undefined): string {
  return saved && isSameMailServer(saved.host, host) ? saved.password : "";
}

/**
 * Where a credential comes from, which is all the browser learns about it:
 * saved in Settings, set in .env, saved but no longer readable (AUTH_SECRET
 * changed since), or not set. For the mail password: as far as it is for the
 * server that is set up.
 */
export type SecretState = "db" | "env" | "unreadable" | "none";
