// Detail page side panels. No client state: rendered on the server.
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { SignatureDrawing } from "@/components/quote-document/quote-document";
import type { QuoteViewCustomer } from "@/lib/quote-view";
import type { Signature } from "@/lib/signature";
import { cn } from "@/lib/utils";
import { Link } from "@/navigation";

export function SideCard({
  title,
  titleId,
  children,
  className,
}: {
  title: string;
  titleId?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={titleId}
      className={cn("rounded-xl border bg-card p-4 text-card-foreground shadow-card sm:p-5 print:hidden", className)}
    >
      <h2 id={titleId} className="mb-3 text-sm font-semibold text-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

function ContactRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="sr-only">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

const linkClass =
  "-my-2.5 inline-flex min-h-11 items-center break-all rounded-sm text-primary underline-offset-4 hover:underline md:-my-1 md:min-h-8";

export function CustomerCard({ customer }: { customer: QuoteViewCustomer }) {
  const t = useTranslations("QuoteDetail.customer");
  const company = customer.companyName;
  const hasContact = Boolean(customer.contactPerson || customer.email || customer.phone || customer.address);

  return (
    <SideCard title={t("title")} titleId="quote-customer-title">
      {company ? <p className="font-semibold leading-snug text-foreground">{company}</p> : null}
      {customer.vatNumber ? (
        <p className="mt-0.5 text-sm tabular-nums text-muted-foreground">
          {t("vatNumber")} {customer.vatNumber}
        </p>
      ) : null}
      {hasContact ? (
        <dl className="mt-3 space-y-2.5 text-sm">
          {customer.contactPerson ? (
            <ContactRow label={t("contact")}>
              {customer.contactPerson}
            </ContactRow>
          ) : null}
          {customer.email ? (
            <ContactRow label={t("email")}>
              <a href={`mailto:${customer.email}`} className={linkClass}>
                {customer.email}
              </a>
            </ContactRow>
          ) : null}
          {customer.phone ? (
            <ContactRow label={t("phone")}>
              <a href={`tel:${customer.phone.replace(/[^\d+#*,;]/g, "")}`} className={linkClass}>
                {customer.phone}
              </a>
            </ContactRow>
          ) : null}
          {customer.address ? (
            <ContactRow label={t("address")}>
              <span className="whitespace-pre-line text-foreground">{customer.address}</span>
            </ContactRow>
          ) : null}
        </dl>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">{t("noContact")}</p>
      )}
      {company ? (
        <div className="mt-4 border-t pt-3">
          <Link
            href={{ pathname: "/quotes", query: { customer: company } }}
            className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline md:min-h-8"
          >
            {t("viewQuotes")}
          </Link>
        </div>
      ) : null}
    </SideCard>
  );
}

export type CustomerAnswer = {
  decision: "accepted" | "declined";
  name: string | null;
  comment: string | null;
  signature: Signature | null;
  /** signed on a device of the business */
  inPerson: boolean;
  ip: string | null;
  /** formatted */
  answeredAt: string;
};

/** What the customer answered on their page. */
export function AnswerCard({ answer, className }: { answer: CustomerAnswer; className?: string }) {
  const t = useTranslations("QuoteDetail.answer");
  const { decision, name, comment, signature, inPerson, ip, answeredAt } = answer;
  return (
    <SideCard title={t(decision)} titleId="quote-answer-title" className={className}>
      {signature ? (
        <div className="mb-3 rounded-lg bg-paper p-3 text-paper-foreground ring-1 ring-border">
          <SignatureDrawing signature={signature} label={t("signatureOf", { name: name ?? "" })} className="h-20 w-full" />
        </div>
      ) : null}
      {name ? <p className="font-semibold leading-snug [overflow-wrap:anywhere]">{name}</p> : null}
      {comment ? <p className="whitespace-pre-wrap break-words text-sm">{comment}</p> : null}
      <p className="mt-1 text-sm tabular-nums text-muted-foreground">
        {answeredAt} · {inPerson ? t("inPerson") : t("online")}
        {ip && !inPerson ? <> · {ip}</> : null}
      </p>
    </SideCard>
  );
}

export type DetailsRow = { label: string; value: string | null };

export function DetailsCard({ rows }: { rows: DetailsRow[] }) {
  const t = useTranslations("QuoteDetail.details");
  const shown = rows.filter((row): row is { label: string; value: string } => Boolean(row.value));
  return (
    <SideCard title={t("title")} titleId="quote-details-title">
      <dl className="divide-y text-sm">
        {shown.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
            <dt className="shrink-0 text-muted-foreground">{row.label}</dt>
            <dd className="min-w-0 break-words text-right font-medium tabular-nums text-foreground">{row.value}</dd>
          </div>
        ))}
      </dl>
    </SideCard>
  );
}

export function ActivityCard({ children, className }: { children: ReactNode; className?: string }) {
  const t = useTranslations("QuoteDetail.activity");
  return (
    <SideCard title={t("title")} titleId="quote-activity-title" className={className}>
      {children}
    </SideCard>
  );
}
