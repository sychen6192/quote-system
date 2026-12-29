// The quote email: HTML and a plain-text part written from the same props
// (not converted from the HTML), so both read well.
import { documentAccent } from "@/components/quote-document/accent";
import { fillLabel } from "@/components/quote-document/label-keys";
import type { AppLocale } from "@/i18n/locales";
import { html } from "@/lib/email/html";
import {
  button,
  emailPage,
  note,
  paragraph,
  plainSignature,
  plainText,
  rows,
  section,
  smallText,
  summaryBox,
  type EmailCompany,
  type EmailRow,
} from "@/lib/email/layout";
import type { QuoteEmailLabels } from "./labels";

export type QuoteEmailProps = {
  lang: AppLocale;
  labels: QuoteEmailLabels;
  subject: string;
  brandColor: string;
  company: EmailCompany;
  quote: {
    number: string;
    title: string | null;
    /** formatted */
    validUntil: string;
    /** formatted with the currency */
    total: string;
    /** who the greeting addresses: contact person, else the company */
    recipientName: string | null;
  };
  /** the sender's personal note (plain text) */
  message?: string | null;
  /** the page where the customer reads and answers the quote; null when there is none */
  link?: string | null;
  payment: EmailRow[];
  footerText: string | null;
  attachmentName: string;
};

function texts({ labels, quote, attachmentName }: QuoteEmailProps) {
  const summary: EmailRow[] = [
    { label: labels.number, value: quote.number },
    ...(quote.title ? [{ label: labels.title, value: quote.title }] : []),
    { label: labels.validUntil, value: quote.validUntil },
  ];
  return {
    preview: fillLabel(labels.preview, { number: quote.number, total: quote.total, date: quote.validUntil }),
    greeting: quote.recipientName
      ? fillLabel(labels.greeting, { name: quote.recipientName })
      : labels.greetingFallback,
    intro: quote.title
      ? fillLabel(labels.introWithTitle, { number: quote.number, title: quote.title })
      : fillLabel(labels.intro, { number: quote.number }),
    summary,
    total: { label: labels.total, value: quote.total },
    attachment: fillLabel(labels.attachment, { filename: attachmentName }),
  };
}

export function quoteEmailHtml(props: QuoteEmailProps): string {
  const { labels, message, link, payment } = props;
  const accent = documentAccent(props.brandColor);
  const t = texts(props);
  return emailPage({
    lang: props.lang,
    title: props.subject,
    preview: t.preview,
    brandColor: props.brandColor,
    company: props.company,
    body: html`${section([paragraph(t.greeting), paragraph(t.intro), message ? note(message, accent) : null])}
${section(
  [
    summaryBox({ title: labels.summary, items: t.summary, total: t.total }, accent),
    link ? button(labels.openOnline, link, accent) : null,
    smallText(t.attachment, { margin: "12px 0 0", color: "#64748B" }),
  ],
  { padding: "4px 32px 0" }
)}
${
  payment.length
    ? section(
        [smallText(labels.paymentDetails, { margin: "0 0 6px", fontWeight: 700, color: "#0F172A" }), rows(payment)],
        { padding: "18px 32px 0" }
      )
    : null
}`,
    closing: labels.closing,
    signOff: labels.signOff,
    footerText: props.footerText,
  });
}

export function quoteEmailText(props: QuoteEmailProps): string {
  const { labels, message, link, payment } = props;
  const t = texts(props);
  const row = (item: EmailRow) => fillLabel(labels.textRow, item);
  return plainText([
    t.greeting,
    t.intro,
    message,
    [labels.summary, ...t.summary.map(row), row(t.total)],
    link ? row({ label: labels.openOnline, value: link }) : null,
    t.attachment,
    payment.length ? [labels.paymentDetails, ...payment.map(row)] : null,
    labels.closing,
    plainSignature(props.company, labels.signOff),
    props.footerText,
  ]);
}
