import { documentAccent } from "@/components/quote-document/accent";
import { documentMoney, formatTotal, present } from "@/components/quote-document/format";
import { fillLabel } from "@/components/quote-document/label-keys";
import type { AppLocale } from "@/i18n/locales";
import {
  button,
  emailPage,
  note,
  paragraph,
  plainSignature,
  plainText,
  section,
  summaryBox,
  type EmailRow,
} from "@/lib/email/layout";
import type { QuoteView } from "@/lib/quote-view";
import type { DocumentBranding } from "@/lib/settings/types";
import { emailCompany } from "./company";
import { quoteEmailLabels, singleLine } from "./labels";

/** To the business: a customer accepted or declined a quote on its page. */
export function answerEmail({
  view,
  answer,
  branding,
  link,
  lang,
}: {
  view: QuoteView;
  answer: { decision: "accepted" | "declined"; name: string | null; comment: string | null };
  branding: DocumentBranding;
  /** the quote in the app; null when its address is not known */
  link: string | null;
  lang: AppLocale;
}): { subject: string; html: string; text: string } {
  const labels = quoteEmailLabels(lang);
  const accent = documentAccent(branding.brandColor);
  const sender = emailCompany(branding.company, lang);
  const footerText = present(branding.footerText);
  const accepted = answer.decision === "accepted";
  const number = view.quotationNumber ?? "";
  const customer = view.customer.companyName ?? view.customer.contactPerson ?? "";
  const subject = singleLine(fillLabel(labels[accepted ? "acceptedSubject" : "declinedSubject"], { customer, number }));
  const body = accepted ? fillLabel(labels.acceptedBody, { name: answer.name ?? customer }) : labels.declinedBody;
  const summary: EmailRow[] = [
    { label: labels.number, value: number },
    ...(view.title ? [{ label: labels.title, value: view.title }] : []),
    { label: labels.customer, value: customer },
  ];
  const total = { label: labels.total, value: formatTotal(view.totals.total, documentMoney(view, branding)) };
  const row = (item: EmailRow) => fillLabel(labels.textRow, item);
  return {
    subject,
    html: emailPage({
      lang,
      title: subject,
      preview: body,
      brandColor: branding.brandColor,
      company: sender,
      body: section([
        paragraph(body),
        answer.comment ? note(answer.comment, accent) : null,
        summaryBox({ title: labels.summary, items: summary, total }, accent),
        link ? button(labels.openQuote, link, accent) : null,
      ]),
      signOff: labels.signOff,
      footerText,
    }),
    text: plainText([
      body,
      answer.comment,
      [labels.summary, ...summary.map(row), row(total)],
      link ? row({ label: labels.openQuote, value: link }) : null,
      plainSignature(sender, labels.signOff),
      footerText,
    ]),
  };
}
