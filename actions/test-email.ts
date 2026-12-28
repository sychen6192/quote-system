"use server";

import { z } from "zod";
import { testEmail } from "@/components/emails/test-email";
import { DEFAULT_LOCALE, LOCALES } from "@/i18n/locales";
import { sendMail } from "@/lib/email/send";
import type { MailFailureReason } from "@/lib/email/types";
import { toFieldErrors } from "@/lib/schemas/quote";
import { createRateLimiter } from "@/lib/server/rate-limit";
import { getSettings } from "@/services/settings";
import { rateLimited, requireAdmin, validationError, type ActionFailure } from "./types";

export type TestEmailResult =
  | { success: true }
  | ActionFailure
  | { success: false; code: "MAIL_DISABLED"; message: string }
  | {
      success: false;
      code: "SEND_FAILED";
      reason: MailFailureReason;
      /** the mail server's own words: what whoever set it up needs to fix it */
      detail: string;
    };

const schema = z.object(
  {
    to: z
      .string({ error: "invalidEmail" })
      .trim()
      .pipe(z.email({ error: "invalidEmail" }).max(254, "tooLong")),
    locale: z.enum(LOCALES, { error: "invalidLocale" }).default(DEFAULT_LOCALE),
  },
  { error: "invalidValue" }
);

// Someone fixing their settings tries a few times in a row; nobody needs more.
const limiter = createRateLimiter({ windowMs: 15 * 60_000, max: 15, maxKeys: 1 });

/** Sends a short message with the saved mail settings, to check that they work. */
export async function sendTestEmail(input: unknown): Promise<TestEmailResult> {
  const denied = await requireAdmin();
  if (denied) return denied;

  const parsed = schema.safeParse(input);
  if (!parsed.success) return validationError(toFieldErrors(parsed.error));
  const { to, locale } = parsed.data;

  const { mail, company, appearance, quote } = await getSettings();
  if (!mail.enabled) return { success: false, code: "MAIL_DISABLED", message: "Email is not configured" };
  const limit = limiter.check("*");
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  const sent = await sendMail(mail, {
    to: [to],
    replyTo: mail.replyTo || company.email,
    ...testEmail({ lang: locale, company, brandColor: appearance.brandColor, footerText: quote.footerText }),
  });
  if (sent.ok) return { success: true };
  console.error(`sendTestEmail: not sent (${sent.reason}): ${sent.detail}`);
  return { success: false, code: "SEND_FAILED", reason: sent.reason, detail: sent.detail };
}
