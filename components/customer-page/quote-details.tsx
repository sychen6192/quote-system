// The quote for phones, where the A4 sheet would be too small to read. Same
// content, labels and formatting as components/quote-document.
import type { ReactNode } from "react";
import {
  amountInWords,
  documentMoney,
  formatAmount,
  formatDocumentTimestamp,
  formatQuantity,
  formatTotal,
  formatUnitPrice,
  showsAmountInWords,
} from "@/components/quote-document/format";
import { fillLabel, type QuoteDocumentLabels } from "@/components/quote-document/label-keys";
import { SignatureDrawing } from "@/components/quote-document/quote-document";
import { metaRows, paymentRows, totalRows, type DocumentRow } from "@/components/quote-document/rows";
import type { QuoteView } from "@/lib/quote-view";
import type { DocumentBranding } from "@/lib/settings/types";

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-4 text-card-foreground shadow-card">
      <h2 className="mb-3 text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Rows({ rows }: { rows: DocumentRow[] }) {
  return (
    <dl className="divide-y text-sm">
      {rows.map((row) => (
        <div key={row.field} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
          <dt className="shrink-0 text-muted-foreground">{row.label}</dt>
          <dd className="min-w-0 break-words text-right font-medium tabular-nums">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Text({ children }: { children: string }) {
  return <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{children}</p>;
}

export function QuoteDetails({
  view,
  branding,
  labels,
  locale,
}: {
  view: QuoteView;
  branding: DocumentBranding;
  labels: QuoteDocumentLabels;
  locale: string;
}) {
  const money = documentMoney(view, branding);
  const { customer, totals, acceptance } = view;
  const payment = paymentRows(branding.payment, labels);
  const recipient = [
    customer.contactPerson && `${labels.attn} ${customer.contactPerson}`,
    customer.address,
    customer.vatNumber && `${labels.vatNumber} ${customer.vatNumber}`,
  ].filter((line): line is string => Boolean(line));

  return (
    <>
      <Block title={labels.colItem}>
        <ol className="divide-y border-b">
          {view.items.map((item, index) => (
            <li key={index} className="pb-4 pt-4 first:pt-0">
              <div className="flex items-baseline justify-between gap-4">
                <p className="min-w-0 font-medium [overflow-wrap:anywhere]">{item.productName}</p>
                <p className="money shrink-0 font-semibold">{formatAmount(item.amount, money)}</p>
              </div>
              <p className="mt-0.5 text-sm tabular-nums text-muted-foreground">
                {formatQuantity(item.quantity, money.currencyLocale)}
                {item.unit ? ` ${item.unit}` : null} × {formatUnitPrice(item.unitPrice, money)}
                {item.isTaxable ? null : ` · ${labels.taxExempt}`}
              </p>
              {item.description ? (
                <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                  {item.description}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
        <dl className="space-y-2 pt-4 text-sm">
          {totalRows(view, money, labels, locale).map((row) => (
            <div key={row.field} className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="money">{row.value}</dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-4 pt-1 text-base font-semibold">
            <dt>{labels.total}</dt>
            <dd className="money">{formatTotal(totals.total, money)}</dd>
          </div>
          {showsAmountInWords(branding.showAmountInWords, money) ? (
            <div className="flex items-baseline justify-between gap-4 text-xs text-muted-foreground">
              <dt className="shrink-0">{labels.amountInWords}</dt>
              <dd className="text-right">{amountInWords(totals.total, money, locale)}</dd>
            </div>
          ) : null}
        </dl>
      </Block>

      <Block title={labels.billTo}>
        {customer.companyName ? <p className="font-medium">{customer.companyName}</p> : null}
        {recipient.map((line) => (
          <p key={line} className="mt-0.5 whitespace-pre-line text-sm text-muted-foreground">
            {line}
          </p>
        ))}
        <div className="mt-3 border-t pt-3">
          <Rows rows={metaRows(view, money, labels, locale)} />
        </div>
      </Block>

      {view.notes ? (
        <Block title={labels.notes}>
          <Text>{view.notes}</Text>
        </Block>
      ) : null}
      {view.terms ? (
        <Block title={labels.terms}>
          <Text>{view.terms}</Text>
        </Block>
      ) : null}
      {payment.length > 0 ? (
        <Block title={labels.paymentDetails}>
          <Rows rows={payment} />
        </Block>
      ) : null}
      {acceptance ? (
        <Block title={labels.customerSignature}>
          {acceptance.signature ? (
            <div className="mb-3 rounded-lg bg-paper p-3 text-paper-foreground">
              <SignatureDrawing
                signature={acceptance.signature}
                label={fillLabel(labels.signatureOf, { name: acceptance.name })}
                className="h-24 w-full"
              />
            </div>
          ) : null}
          <p className="font-medium [overflow-wrap:anywhere]">{acceptance.name}</p>
          <p className="text-sm tabular-nums text-muted-foreground">
            {formatDocumentTimestamp(acceptance.at, locale, branding.timezone)}
          </p>
        </Block>
      ) : null}
    </>
  );
}
