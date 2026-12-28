"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { quotations } from "@/db/schema";
import { quoteEmailHtml, quoteEmailText } from "@/components/emails/quote-email";
import { quoteEmailProps } from "@/components/emails/quote-email-props";
import { LOCALES, localeOfRegion } from "@/i18n/locales";
import { requestOrigin } from "@/lib/auth/http";
import { todayInTimeZone } from "@/lib/dates";
import { uniqueEmails } from "@/lib/email/address";
import { sendMail } from "@/lib/email/send";
import type { MailFailureReason } from "@/lib/email/types";
import { localizedPdfFilename } from "@/lib/pdf/labels";
import { renderQuotePdf } from "@/lib/pdf/quote-pdf";
import { isPrivateOrigin } from "@/lib/public-url";
import { quoteViewFromRecord } from "@/lib/quote-view";
import { quoteIdSchema, toFieldErrors } from "@/lib/schemas/quote";
import { customerLink, sharingOrigin } from "@/lib/server/customer-link";
import { checkAll, createRateLimiter, getClientIp } from "@/lib/server/rate-limit";
import { QUOTE_STATUS_VALUES, normalizeStatus } from "@/lib/status";
import { recordQuoteEvent } from "@/services/events";
import { StatusChanged, ensureQuoteLink, offerQuote } from "@/services/quote-links";
import { getQuoteById } from "@/services/quotes";
import { getDocumentBranding, getSettings } from "@/services/settings";
import {
  authorize,
  conflict,
  notFound,
  rateLimited,
  validationError,
  type ActionFailure,
} from "./types";

export type SendEmailResult =
  /** `refused`: copies the mail server did not take */
  | { success: true; refused: string[] }
  | ActionFailure
  | { success: false; code: "MAIL_DISABLED" | "NO_RECIPIENT"; message: string }
  /** `reason` is null when the message could not even be built. */
  | { success: false; code: "SEND_FAILED"; reason: MailFailureReason | null; message: string };

const emailAddress = z
  .string({ error: "invalidEmail" })
  .trim()
  .pipe(z.email({ error: "invalidEmail" }).max(254, "tooLong"));

const sendEmailSchema = z.object({
  id: quoteIdSchema,
  /** defaults to the customer's email */
  to: z.union([z.literal(""), emailAddress], { error: "invalidEmail" }).optional(),
  cc: z.array(emailAddress, { error: "invalidEmail" }).max(5, "tooManyRecipients").optional(),
  message: z.string({ error: "invalidText" }).max(2000, "messageTooLong").optional(),
  locale: z.enum(LOCALES, { error: "invalidLocale" }).optional(),
  /** add a button to the page where the customer can answer, if they could open it */
  link: z.boolean({ error: "invalidValue" }).optional(),
  /** the status on the page: nothing is sent if it is another one by now, such as the customer's "no" */
  from: z.enum(QUOTE_STATUS_VALUES, { error: "invalidStatus" }).optional(),
}, { error: "invalidValue" });

export type SendEmailInput = z.input<typeof sendEmailSchema>;

// Per process; stops a leaked session (or an open install) from turning the
// verified sender domain into a spam relay. The address comes from
// X-Forwarded-For, which a direct client can rotate, so a shared hourly cap
// bounds the total too.
const limiter = createRateLimiter({ windowMs: 60 * 60_000, max: 20 });
const overallLimiter = createRateLimiter({ windowMs: 60 * 60_000, max: 50, maxKeys: 1 });

/**
 * Emails a quote as a PDF attachment. Everything in the message is loaded
 * from the database by id; the client only picks recipient, CC, note and
 * language.
 */
export async function sendQuoteEmail(input: unknown): Promise<SendEmailResult> {
  const { viewer, denied } = await authorize();
  if (denied) return denied;

  const parsed = sendEmailSchema.safeParse(input);
  if (!parsed.success) return validationError(toFieldErrors(parsed.error));
  const { id, to, cc = [], message = "", locale, link: withLink = false, from } = parsed.data;

  try {
    const settings = await getSettings();
    if (!settings.mail.enabled) {
      return { success: false, code: "MAIL_DISABLED", message: "Email is not configured" };
    }

    const requestHeaders = await headers();
    const ip = getClientIp(requestHeaders);
    const limit = checkAll([
      [limiter, ip],
      [overallLimiter, "*"],
    ]);
    if (!limit.ok) return rateLimited(limit.retryAfterMs);

    const quote = await getQuoteById(id);
    if (!quote) return notFound(`Quote ${id}`);
    const status = normalizeStatus(quote.status);
    if (from !== undefined && from !== status) {
      revalidatePath("/[locale]", "layout");
      return conflict(new StatusChanged(id, status, from).message);
    }

    const recipient = to || quote.customer?.email?.trim() || "";
    if (!emailAddress.safeParse(recipient).success) {
      return { success: false, code: "NO_RECIPIENT", message: "No recipient email address" };
    }
    const ccList = uniqueEmails([...settings.mail.ccEmails, ...cc], recipient);
    const lang = locale ?? localeOfRegion(settings.money.currencyLocale);

    const branding = await getDocumentBranding("pdf");
    const today = todayInTimeZone(settings.region.timezone);
    const filename = localizedPdfFilename(quote.quotationNumber, lang);
    const pdf = await renderQuotePdf(quote, branding, { lang, today });
    const origin = withLink ? await sharingOrigin(settings, requestHeaders) : null;
    const key =
      origin && !isPrivateOrigin(origin)
        ? await ensureQuoteLink(viewer, id, { markSent: false, origin: requestOrigin(requestHeaders) })
        : null;
    const props = quoteEmailProps({
      view: quoteViewFromRecord(quote, { today, currency: branding.currency }),
      branding,
      lang,
      message,
      link: origin && key ? customerLink(origin, lang, key) : null,
      attachmentName: filename,
    });
    const sent = await sendMail(settings.mail, {
      to: [recipient],
      cc: ccList,
      replyTo: settings.mail.replyTo || settings.company.email,
      subject: props.subject,
      html: quoteEmailHtml(props),
      text: quoteEmailText(props),
      attachments: [{ filename, content: pdf, contentType: "application/pdf" }],
    });
    if (!sent.ok) {
      console.error(`sendQuoteEmail: not sent (${sent.reason}): ${sent.detail}`);
      return { success: false, code: "SEND_FAILED", reason: sent.reason, message: "The email could not be sent" };
    }

    const { refused } = sent;
    if (refused.length > 0) console.error(`sendQuoteEmail: copies not taken: ${refused.join(", ")}`);
    try {
      await db.transaction(async (tx) => {
        const [row] = await tx
          .select({ status: quotations.status })
          .from(quotations)
          .where(eq(quotations.id, id))
          .for("update");
        if (!row) return;
        const now = new Date();
        await tx.update(quotations).set({ sentAt: now, updatedAt: now }).where(eq(quotations.id, id));
        await recordQuoteEvent(tx, viewer, id, "emailed", {
          to: recipient,
          cc: ccList.filter((address) => !refused.includes(address)),
        });
        // An answer that the customer gave while this was on its way stands.
        if (normalizeStatus(row.status) === status) await offerQuote(tx, viewer, id, status);
      });
      revalidatePath("/[locale]", "layout");
    } catch (error) {
      // The email is already out; report success but keep the failure visible in logs.
      console.error("sendQuoteEmail: sent, but recording it failed:", error);
    }
    return { success: true, refused };
  } catch (error) {
    console.error("sendQuoteEmail failed:", error);
    return { success: false, code: "SEND_FAILED", reason: null, message: "The email could not be sent" };
  }
}
