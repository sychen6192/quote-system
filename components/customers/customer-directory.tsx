import { useTranslations } from "next-intl";
import { Link } from "@/navigation";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { CustomerActionsMenu } from "./customer-actions";

/** One directory row, formatted on the server. */
export type CustomerRowView = {
  key: string;
  companyName: string;
  vatNumber: string | null;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  quoteCount: number;
  /** formatted money; null when nothing was accepted */
  acceptedTotal: string | null;
  lastQuoteLabel: string;
  lastQuoteId: number | null;
};

const quotesOf = (name: string) => ({ pathname: "/quotes" as const, query: { customer: name } });

// Rows and cards are one big link (the ::after overlay); what sits on top of
// it needs z-10 to stay clickable.
const INNER_LINK = "relative z-10 underline-offset-4 hover:text-primary hover:underline";

function NewQuoteButton({
  name,
  quiet = false,
  className,
}: {
  name: string;
  /** Text only, for a table where every row repeats it. */
  quiet?: boolean;
  className?: string;
}) {
  const t = useTranslations("Customers");
  return (
    <Button
      asChild
      variant={quiet ? "ghost" : "outline"}
      size="sm"
      className={cn(
        "relative z-10 rounded-lg",
        quiet ? "px-2.5 text-primary hover:text-primary" : "bg-card",
        className
      )}
    >
      <Link
        href={{ pathname: "/quotes/new", query: { customer: name } }}
        aria-label={t("newQuoteFor", { name })}
      >
        {t("newQuote")}
      </Link>
    </Button>
  );
}

function PhoneLink({ phone, className }: { phone: string; className?: string }) {
  const t = useTranslations("Customers");
  return (
    <a
      href={`tel:${phone.replace(/[^\d+#*,;]/g, "")}`}
      title={t("callTo", { phone })}
      className={cn(INNER_LINK, "shrink-0 whitespace-nowrap tabular-nums", className)}
    >
      {phone}
    </a>
  );
}

function EmailLink({ email, className }: { email: string; className?: string }) {
  const t = useTranslations("Customers");
  return (
    <a
      href={`mailto:${email}`}
      title={t("emailTo", { email })}
      className={cn(INNER_LINK, "min-w-0 truncate", className)}
    >
      {email}
    </a>
  );
}

/** Table cell: the contact's name over one line with phone and email. */
function ContactCell({ row }: { row: CustomerRowView }) {
  const t = useTranslations("Customers");
  if (!row.contactPerson && !row.email && !row.phone) {
    return (
      <>
        <span aria-hidden="true" className="text-muted-foreground">
          —
        </span>
        <span className="sr-only">{t("noContact")}</span>
      </>
    );
  }
  return (
    <div className="w-max max-w-[19rem] min-w-0">
      {row.contactPerson ? <p className="truncate text-foreground">{row.contactPerson}</p> : null}
      {row.phone || row.email ? (
        <p
          className={cn(
            "flex min-w-0 items-baseline gap-x-2 text-muted-foreground",
            row.contactPerson && "text-xs"
          )}
        >
          {row.phone ? <PhoneLink phone={row.phone} /> : null}
          {row.phone && row.email ? <span aria-hidden="true">·</span> : null}
          {row.email ? <EmailLink email={row.email} /> : null}
        </p>
      ) : null}
    </div>
  );
}

/** Desktop (lg+) customer table; each row opens that customer's quotes. */
export function CustomerTable({ rows }: { rows: CustomerRowView[] }) {
  const t = useTranslations("Customers");
  return (
    <div className="hidden overflow-hidden rounded-xl border bg-card shadow-card lg:block">
      <Table>
        <TableCaption className="sr-only">{t("table.caption")}</TableCaption>
        <TableHeader>
          <TableRow className="bg-muted/50 hover:bg-muted/50">
            <TableHead className="h-11 pl-5 text-xs font-medium">{t("table.company")}</TableHead>
            <TableHead className="h-11 text-xs font-medium">{t("table.contact")}</TableHead>
            <TableHead className="h-11 pl-6 text-right text-xs font-medium">{t("table.quotes")}</TableHead>
            <TableHead className="h-11 pl-6 text-right text-xs font-medium">{t("table.accepted")}</TableHead>
            <TableHead className="hidden h-11 pl-8 text-xs font-medium xl:table-cell">
              {t("table.lastQuote")}
            </TableHead>
            <TableHead className="h-11 pr-3 text-right text-xs font-medium">
              <span className="sr-only">{t("table.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.key}
              className="group relative hover:bg-muted/40 has-[a:focus-visible]:bg-muted/60"
            >
              {/* w-full + max-w-0: the company column takes the space left and truncates. */}
              <TableCell className="w-full max-w-0 py-3 pl-5">
                {/* The ::after overlay makes the whole row open the customer's quotes. */}
                <Link
                  href={quotesOf(row.companyName)}
                  aria-label={t("viewQuotesOf", { name: row.companyName })}
                  title={row.companyName}
                  className="block truncate font-medium text-foreground after:absolute after:inset-0 after:content-[''] group-hover:text-primary"
                >
                  {row.companyName}
                </Link>
                {row.vatNumber ? (
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {t("vat", { vat: row.vatNumber })}
                  </p>
                ) : null}
              </TableCell>
              <TableCell className="py-3">
                <ContactCell row={row} />
              </TableCell>
              <TableCell className="py-3 pl-6 text-right font-medium tabular-nums text-foreground">
                {row.quoteCount}
              </TableCell>
              <TableCell className="money py-3 pl-6 text-right font-medium text-foreground">
                {row.acceptedTotal ?? <span className="font-normal text-muted-foreground">—</span>}
              </TableCell>
              <TableCell className="hidden whitespace-nowrap py-3 pl-8 tabular-nums text-muted-foreground xl:table-cell">
                {row.lastQuoteId !== null && row.lastQuoteLabel ? (
                  <Link href={`/quotes/${row.lastQuoteId}`} title={t("openLastQuote")} className={INNER_LINK}>
                    {row.lastQuoteLabel}
                  </Link>
                ) : (
                  row.lastQuoteLabel || "—"
                )}
              </TableCell>
              <TableCell className="py-2 pr-3">
                <div className="flex items-center justify-end gap-1">
                  <NewQuoteButton name={row.companyName} quiet className="h-8" />
                  <CustomerActionsMenu
                    name={row.companyName}
                    email={row.email}
                    phone={row.phone}
                    lastQuoteId={row.lastQuoteId}
                    className="relative z-10"
                  />
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Phone and tablet (< lg) customer cards, two columns from md; a card opens the customer's quotes. */
export function CustomerCards({ rows }: { rows: CustomerRowView[] }) {
  const t = useTranslations("Customers");
  return (
    <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 lg:hidden">
      {rows.map((row) => (
        <li
          key={row.key}
          className="relative flex flex-col rounded-xl border bg-card p-4 shadow-card transition-colors has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring"
        >
          <div className="flex items-start gap-3 pb-3">
            <div className="min-w-0 flex-1">
              <Link
                href={quotesOf(row.companyName)}
                aria-label={t("viewQuotesOf", { name: row.companyName })}
                className="block truncate text-base font-semibold leading-snug text-foreground outline-none after:absolute after:inset-0 after:rounded-xl after:content-['']"
              >
                {row.companyName}
              </Link>
              {row.vatNumber ? (
                <p className="text-xs tabular-nums text-muted-foreground">
                  {t("vat", { vat: row.vatNumber })}
                </p>
              ) : null}
            </div>
            <CustomerActionsMenu
              name={row.companyName}
              email={row.email}
              phone={row.phone}
              lastQuoteId={row.lastQuoteId}
              className="relative z-10 -mr-2 -mt-2 shrink-0"
            />
          </div>

          {row.contactPerson || row.phone || row.email ? (
            <div className="-mt-2 pb-3 text-sm">
              {row.contactPerson || row.phone ? (
                <p className="flex min-h-8 min-w-0 items-center gap-x-2">
                  {row.contactPerson ? (
                    <span className="truncate text-foreground">{row.contactPerson}</span>
                  ) : null}
                  {row.phone ? <PhoneLink phone={row.phone} className="py-1.5 text-muted-foreground" /> : null}
                </p>
              ) : null}
              {row.email ? (
                <p className="flex min-h-8 min-w-0 items-center">
                  <EmailLink email={row.email} className="py-1.5 text-muted-foreground" />
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="mt-auto flex items-center justify-between gap-3 border-t pt-3">
            <div className="min-w-0">
              <p className="truncate text-sm text-foreground">
                {t("quoteCount", { count: row.quoteCount })}
                {row.acceptedTotal ? (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="tabular-nums">{t("acceptedShort", { amount: row.acceptedTotal })}</span>
                  </>
                ) : null}
              </p>
              {row.lastQuoteLabel ? (
                <p className="truncate text-xs tabular-nums text-muted-foreground">
                  {t("lastQuoteOn", { date: row.lastQuoteLabel })}
                </p>
              ) : null}
            </div>
            <NewQuoteButton name={row.companyName} className="h-10 shrink-0" />
          </div>
        </li>
      ))}
    </ul>
  );
}
