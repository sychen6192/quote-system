// Which facts, payment details and totals a quote shows, for every layout of
// the document (A4 sheet, PDF, phones). Pure and client-safe.
import type { QuoteView } from "@/lib/quote-view";
import type { DocumentBranding } from "@/lib/settings/types";
import { formatAmount, formatDocumentDate, formatRate, present, type DocumentMoney } from "./format";
import { fillLabel, type QuoteDocumentLabels } from "./label-keys";

export type DocumentRow = {
  /** the form field it comes from */
  field: string;
  label: string;
  value: string;
};

const filled = (rows: { field: string; label: string; value: string | null }[]): DocumentRow[] =>
  rows.filter((row): row is DocumentRow => row.value !== null && row.value !== "");

export function metaRows(
  view: QuoteView,
  money: DocumentMoney,
  labels: QuoteDocumentLabels,
  locale: string
): DocumentRow[] {
  return filled([
    { field: "issuedDate", label: labels.issuedDate, value: formatDocumentDate(view.issuedDate, locale) },
    { field: "validUntil", label: labels.validUntil, value: formatDocumentDate(view.validUntil, locale) },
    { field: "salesperson", label: labels.salesperson, value: present(view.salesperson) },
    { field: "paymentTerms", label: labels.paymentTerms, value: present(view.paymentTerms) },
    { field: "deliveryMethod", label: labels.deliveryMethod, value: present(view.deliveryMethod) },
    { field: "deliveryDate", label: labels.deliveryDate, value: formatDocumentDate(view.deliveryDate, locale) },
    { field: "currency", label: labels.currency, value: money.currency },
  ]);
}

export function paymentRows(payment: DocumentBranding["payment"], labels: QuoteDocumentLabels): DocumentRow[] {
  if (!payment) return [];
  return filled([
    { field: "bankName", label: labels.bankName, value: present(payment.bankName) },
    { field: "bankCode", label: labels.bankCode, value: present(payment.bankCode) },
    { field: "accountName", label: labels.accountName, value: present(payment.accountName) },
    { field: "accountNumber", label: labels.accountNumber, value: present(payment.accountNumber) },
  ]);
}

/** Everything above the grand total. The PDF's font has no real minus sign. */
export function totalRows(
  { totals, discount, taxRate }: QuoteView,
  money: DocumentMoney,
  labels: QuoteDocumentLabels,
  locale: string,
  { minus = "−" }: { minus?: string } = {}
): DocumentRow[] {
  const amount = (cents: number) => formatAmount(cents, money);
  return [
    { field: "totals.subtotal", label: labels.subtotal, value: amount(totals.subtotal) },
    ...(totals.discount > 0
      ? [
          {
            field: "totals.discount",
            label:
              discount.type === "percent"
                ? fillLabel(labels.discountPercent, { percent: formatRate(discount.value, locale) })
                : labels.discount,
            value: `${minus}${amount(totals.discount)}`,
          },
        ]
      : []),
    {
      field: "totals.tax",
      label: fillLabel(labels.tax, { rate: formatRate(taxRate, locale) }),
      value: amount(totals.tax),
    },
    ...(totals.otherFees > 0
      ? [{ field: "totals.otherFees", label: labels.otherFees, value: amount(totals.otherFees) }]
      : []),
  ];
}
