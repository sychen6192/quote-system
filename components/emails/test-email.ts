import { fillLabel } from "@/components/quote-document/label-keys";
import type { AppLocale } from "@/i18n/locales";
import { emailPage, paragraph, plainSignature, plainText, section } from "@/lib/email/layout";
import type { EffectiveSettings } from "@/lib/settings/types";
import { emailCompany } from "./company";
import { quoteEmailLabels, singleLine } from "./labels";

/** What the "Send a test" button in Settings sends. */
export function testEmail({
  lang,
  company,
  brandColor,
  footerText,
}: {
  lang: AppLocale;
  company: EffectiveSettings["company"];
  brandColor: string;
  footerText: string;
}): { subject: string; html: string; text: string } {
  const labels = quoteEmailLabels(lang);
  const sender = emailCompany(company, lang);
  const subject = singleLine(fillLabel(labels.testSubject, { company: sender.name }));
  return {
    subject,
    html: emailPage({
      lang,
      title: subject,
      preview: labels.testBody,
      brandColor,
      company: sender,
      body: section(paragraph(labels.testBody)),
      signOff: labels.signOff,
      footerText,
    }),
    text: plainText([labels.testBody, plainSignature(sender, labels.signOff), footerText]),
  };
}
