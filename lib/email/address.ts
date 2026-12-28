import type { MailAddress } from "./types";

/** RFC 5322 display name: quoted, with " and \ escaped and no line breaks. */
export function formatAddress({ name, email }: MailAddress): string {
  const clean = name.replace(/[\r\n]+/g, " ").trim();
  if (!clean) return email;
  return `"${clean.replace(/(["\\])/g, "\\$1")}" <${email}>`;
}

/** Drops repeats (ignoring case) and anyone in `exclude`, keeping the order. */
export function uniqueEmails(emails: readonly string[], ...exclude: string[]): string[] {
  const seen = new Set(exclude.map((email) => email.toLowerCase()));
  return emails.filter((email) => {
    const key = email.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
