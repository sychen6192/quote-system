// The email that tells the business what a customer answered online.
import "server-only";
import { answerEmail } from "@/components/emails/answer-email";
import { localeOfRegion } from "@/i18n/locales";
import { todayInTimeZone } from "@/lib/dates";
import { sendMail } from "@/lib/email/send";
import { minorUnitStep } from "@/lib/money";
import { localizedPdfFilename } from "@/lib/pdf/labels";
import { renderQuotePdf } from "@/lib/pdf/quote-pdf";
import { quoteViewFromRecord } from "@/lib/quote-view";
import type { EffectiveSettings } from "@/lib/settings/types";
import { linkCreator, type SharedQuote } from "@/services/quote-links";
import { getDocumentBranding, getSettings } from "@/services/settings";

/** Without a person to write to: the company's own mailbox. */
function companyMailbox({ mail, company }: EffectiveSettings): string {
  // Resend's sender address need not be a mailbox; an SMTP account's is.
  return mail.replyTo || company.email || (mail.transport === "smtp" ? mail.senderEmail : "");
}

/**
 * To the person who made the link. Accepted: with the signed PDF attached, a
 * copy that no later change can touch. The answer is already saved, so a
 * failure is only logged.
 */
export async function notifyOfAnswer(quote: SharedQuote): Promise<void> {
  const answer = quote.answers[0];
  if (!answer) return;
  try {
    const settings = await getSettings();
    if (!settings.mail.enabled) return;
    const { email, origin } = await linkCreator(quote.id);
    const to = email ?? companyMailbox(settings);
    if (!to) {
      console.warn("notifyOfAnswer: nobody to write to, set a company email or a reply-to address");
      return;
    }
    const lang = localeOfRegion(settings.money.currencyLocale);
    const today = todayInTimeZone(settings.region.timezone);
    const branding = await getDocumentBranding("pdf");
    const accepted = answer.decision === "accepted";
    const { subject, html, text } = answerEmail({
      view: quoteViewFromRecord(quote, { today, minorUnitStep: minorUnitStep(branding.fractionDigits) }),
      answer,
      branding,
      link: origin ? `${origin}/${lang}/quotes/${quote.id}` : null,
      lang,
    });
    const sent = await sendMail(settings.mail, {
      to: [to],
      subject,
      html,
      text,
      attachments: accepted
        ? [
            {
              filename: localizedPdfFilename(quote.quotationNumber, lang),
              content: await renderQuotePdf(quote, branding, { lang, today }),
              contentType: "application/pdf",
            },
          ]
        : [],
    });
    if (!sent.ok) console.error(`notifyOfAnswer: not sent (${sent.reason}): ${sent.detail}`);
  } catch (error) {
    console.error("notifyOfAnswer failed:", error);
  }
}
