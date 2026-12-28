// QuoteView + branding → the quote email's props, all text pre-formatted. Pure.
import {
  documentMoney,
  formatDocumentDate,
  formatTotal,
  present,
} from "@/components/quote-document/format";
import type { AppLocale } from "@/i18n/locales";
import type { QuoteView } from "@/lib/quote-view";
import type { DocumentBranding } from "@/lib/settings/types";
import { emailCompany } from "./company";
import { quoteEmailLabels, quoteEmailSubject } from "./labels";
import type { QuoteEmailProps } from "./quote-email";

export function quoteEmailProps({
  view,
  branding,
  lang,
  message,
  link,
  attachmentName,
}: {
  view: QuoteView;
  branding: DocumentBranding;
  lang: AppLocale;
  message?: string | null;
  link?: string | null;
  attachmentName: string;
}): QuoteEmailProps {
  const labels = quoteEmailLabels(lang);
  const { payment } = branding;
  const company = emailCompany(branding.company, lang);
  return {
    lang,
    labels,
    subject: quoteEmailSubject(lang, view.quotationNumber ?? "", company.name),
    brandColor: branding.brandColor,
    company,
    quote: {
      number: view.quotationNumber ?? "",
      title: view.title,
      validUntil: formatDocumentDate(view.validUntil, lang),
      total: formatTotal(
        view.totals.total,
        documentMoney(view, {
          currency: branding.currency,
          currencyLocale: branding.currencyLocale,
          fractionDigits: branding.fractionDigits,
        })
      ),
      recipientName: view.customer.contactPerson ?? view.customer.companyName,
    },
    message: present(message ?? null),
    link: link ?? null,
    payment: payment
      ? [
          { label: labels.bankName, value: present(payment.bankName) },
          { label: labels.bankCode, value: present(payment.bankCode) },
          { label: labels.accountName, value: present(payment.accountName) },
          { label: labels.accountNumber, value: present(payment.accountNumber) },
        ].filter((row): row is { label: string; value: string } => row.value !== null)
      : [],
    footerText: present(branding.footerText),
    attachmentName,
  };
}

