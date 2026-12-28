import { cache, type ReactNode } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ArrowLeft, CircleCheck, CircleX, Clock, Download } from "lucide-react";
import { DownloadLink } from "@/components/app-shell/download-link";
import { AuthPage, signInBranding } from "@/components/auth/auth-page";
import { AnswerButtons, AnswerProvider, type AnswerableQuote } from "@/components/customer-page/answer-panel";
import { CompanyContact } from "@/components/customer-page/company-contact";
import { QuoteDetails } from "@/components/customer-page/quote-details";
import { ViewBeacon } from "@/components/customer-page/view-beacon";
import LanguageSwitcher from "@/components/language-switcher";
import { DocumentViewer } from "@/components/quote-detail/document-viewer";
import { validityOf } from "@/components/quote-detail/model";
import {
  documentMoney,
  formatDocumentDate,
  formatDocumentTimestamp,
  formatTotal,
} from "@/components/quote-document/format";
import { getQuoteDocumentLabels } from "@/components/quote-document/labels";
import { PRINT_CSS } from "@/components/quote-document/print-css";
import { QuoteDocument } from "@/components/quote-document/quote-document";
import { Button } from "@/components/ui/button";
import { getSignedIn } from "@/lib/auth/guard";
import { pickCompanyName } from "@/lib/company-name";
import { todayInTimeZone } from "@/lib/dates";
import { minorUnitStep } from "@/lib/money";
import { localizedPdfFilename } from "@/lib/pdf/labels";
import { quoteViewFromRecord } from "@/lib/quote-view";
import { normalizeStatus } from "@/lib/status";
import { cn } from "@/lib/utils";
import { Link, routing } from "@/navigation";
import { findSharedQuote, quoteContentVersion } from "@/services/quote-links";
import { getDocumentBranding } from "@/services/settings";

export const dynamic = "force-dynamic";

type Params = Promise<{ locale: string; token: string }>;

const loadSharedQuote = cache(findSharedQuote);

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, token } = await params;
  const [t, quote, { name }] = await Promise.all([
    getTranslations({ locale, namespace: "CustomerPage" }),
    loadSharedQuote(token),
    signInBranding(locale),
  ]);
  const title = quote ? t("title", { number: quote.quotationNumber }) : t("gone.title");
  const description = t("description");
  return {
    title,
    description,
    // Chat apps show this next to the link: no amounts, no customer.
    openGraph: { title: `${title}｜${name}`, description, siteName: name },
    robots: { index: false, follow: false },
    // The address is the permission, so no other site gets it as a referrer. Not
    // "no-referrer": the answer would then be posted without its origin and be refused.
    referrer: "same-origin",
  };
}

const NOTICE = {
  accepted: { icon: CircleCheck, className: "border-success/30 bg-success/10 [&_svg]:text-success" },
  declined: { icon: CircleX, className: "border-border bg-muted [&_svg]:text-muted-foreground" },
  expired: { icon: Clock, className: "border-warning/30 bg-warning/10 [&_svg]:text-warning" },
};

function Notice({ kind, title, children }: { kind: keyof typeof NOTICE; title: string; children?: ReactNode }) {
  const { icon: Icon, className } = NOTICE[kind];
  return (
    <div role="status" className={cn("flex gap-3 rounded-lg border p-3.5 text-sm text-foreground", className)}>
      <Icon aria-hidden="true" className="mt-px size-5 shrink-0" />
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        {children ? <p className="mt-0.5 break-words tabular-nums">{children}</p> : null}
      </div>
    </div>
  );
}

/** What the customer gets a link to: the quote, and a way to accept or decline it. No sign-in. */
export default async function CustomerQuotePage({ params }: { params: Params }) {
  const { locale, token } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const [t, quote, staff, branding, labels, { logoUrl }] = await Promise.all([
    getTranslations("CustomerPage"),
    loadSharedQuote(token),
    getSignedIn(),
    getDocumentBranding("html"),
    getQuoteDocumentLabels(locale),
    signInBranding(locale),
  ]);
  const message = { locale, logoUrl, languageHref: () => `/q/${encodeURIComponent(token)}` };

  if (!quote) return <AuthPage {...message} heading={t("gone.title")} description={t("gone.description")} />;
  if (normalizeStatus(quote.status) === "draft") {
    return (
      <AuthPage {...message} heading={t("draft.title")} description={t("draft.description")}>
        <CompanyContact company={branding.company} className="text-center" />
      </AuthPage>
    );
  }

  const today = todayInTimeZone(branding.timezone);
  const view = quoteViewFromRecord(quote, { today, minorUnitStep: minorUnitStep(branding.fractionDigits) });
  // The company seal takes a sign-in everywhere else.
  const customerBranding = {
    ...branding,
    stampSrc: branding.stampSrc?.replace("/api/branding/stamp", `/api/q/${token}/stamp`) ?? null,
  };
  const number = quote.quotationNumber;
  const total = formatTotal(view.totals.total, documentMoney(view, branding));
  const validUntil = formatDocumentDate(view.validUntil, locale);
  const validity = validityOf(view.validUntil, today, view.displayStatus);
  const companyName = pickCompanyName(branding.company.name, branding.company.nameLocal, locale);
  const answerable: AnswerableQuote | null =
    view.displayStatus === "sent" ? { token, version: quoteContentVersion(quote), number, total } : null;

  const page = (
    <div className={cn("print:p-0", answerable && "pb-24 md:pb-0")}>
      <style>{PRINT_CSS}</style>
      <header className="border-b bg-card pt-safe print:hidden">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 min-w-10 max-w-28 shrink-0 items-center justify-center rounded-lg bg-paper px-1.5 ring-1 ring-border">
              {/* eslint-disable-next-line @next/next/no-img-element -- cache-busted branding route, no optimisation */}
              <img src={logoUrl} alt="" className="h-7 w-auto max-w-full object-contain" />
            </div>
            <p className="min-w-0 truncate font-semibold">{companyName}</p>
          </div>
          <LanguageSwitcher className="shrink-0" />
        </div>
      </header>

      {staff ? (
        <div className="border-b bg-info/10 print:hidden">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 px-4 py-1.5 text-sm md:px-6">
            <p className="min-w-0 flex-1 basis-64 py-1.5">{t(answerable ? "staff.note" : "staff.noteAnswered")}</p>
            <Link
              href={`/quotes/${quote.id}`}
              className="inline-flex min-h-11 items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline md:min-h-9"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              {t("staff.back")}
            </Link>
          </div>
        </div>
      ) : null}

      <div className="mx-auto grid max-w-6xl items-start gap-4 px-4 py-4 md:gap-6 md:px-6 md:py-6 lg:grid-cols-[minmax(0,1fr)_20rem] print:block print:max-w-none print:p-0">
        <section
          aria-labelledby="customer-quote-title"
          className="space-y-5 rounded-xl border bg-card p-4 text-card-foreground shadow-card sm:p-5 lg:sticky lg:top-6 lg:order-2 print:hidden"
        >
          <div>
            <h1 id="customer-quote-title" className="text-lg font-semibold tracking-tight [overflow-wrap:anywhere]">
              {t("title", { number })}
            </h1>
            {view.title ? <p className="mt-0.5 text-muted-foreground">{view.title}</p> : null}
          </div>
          <div>
            <p className="text-sm text-muted-foreground">{t("total")}</p>
            <p className="money text-3xl font-semibold tracking-tight">{total}</p>
            {answerable ? (
              <p
                className={cn(
                  "mt-1 text-sm tabular-nums text-muted-foreground",
                  validity.kind === "soon" && "font-medium text-warning"
                )}
              >
                {t("validUntil", { date: validUntil })}
                {validity.kind === "soon" ? <> · {t("daysLeft", { days: validity.days })}</> : null}
              </p>
            ) : null}
          </div>

          {view.displayStatus === "expired" ? (
            <Notice kind="expired" title={t("expired.title", { date: validUntil })}>
              {t("expired.hint")}
            </Notice>
          ) : null}
          {view.displayStatus === "accepted" ? (
            <Notice kind="accepted" title={t("accepted")}>
              {view.acceptance ? (
                <>
                  {view.acceptance.name} ·{" "}
                  {formatDocumentTimestamp(view.acceptance.at, locale, branding.timezone)}
                </>
              ) : null}
            </Notice>
          ) : null}
          {view.displayStatus === "rejected" ? <Notice kind="declined" title={t("declined")} /> : null}

          <div className="grid gap-2">
            {answerable ? (
              <AnswerButtons className="hidden gap-2 md:grid" buttonClassName="h-11 w-full text-base" />
            ) : null}
            <Button asChild variant="outline" className="h-11 w-full">
              <DownloadLink
                href={`/api/q/${token}/pdf?download=1&lang=${encodeURIComponent(locale)}`}
                filename={localizedPdfFilename(number, locale)}
              >
                <Download aria-hidden="true" />
                {t("downloadPdf")}
              </DownloadLink>
            </Button>
          </div>

          <CompanyContact company={branding.company} className="hidden border-t pt-4 md:block" />
        </section>

        <div className="min-w-0">
          <div className="space-y-4 md:hidden print:hidden">
            <QuoteDetails view={view} branding={customerBranding} labels={labels} locale={locale} />
            <CompanyContact
              company={branding.company}
              className="rounded-xl border bg-card p-4 text-card-foreground shadow-card"
            />
          </div>
          <div className="hidden md:block print:block">
            <DocumentViewer>
              <QuoteDocument
                id="printable-content"
                view={view}
                branding={customerBranding}
                labels={labels}
                locale={locale}
              />
            </DocumentViewer>
          </div>
        </div>
      </div>

      {answerable ? (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 px-4 pb-safe-3 pt-3 backdrop-blur-md md:hidden print:hidden">
          <AnswerButtons
            className="mx-auto flex max-w-lg gap-2 pl-safe pr-safe"
            buttonClassName="h-12 flex-1 text-[15px]"
          />
        </div>
      ) : null}
      {staff ? null : <ViewBeacon token={token} />}
    </div>
  );
  return answerable ? <AnswerProvider quote={answerable}>{page}</AnswerProvider> : page;
}
