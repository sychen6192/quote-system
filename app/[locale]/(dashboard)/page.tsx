import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link, routing } from "@/navigation";
import { Button } from "@/components/ui/button";
import { PageContainer, PageHeader } from "@/components/app-shell/page-header";
import { pagePath, requireSession } from "@/components/app-shell/require-session";
import { formatIsoDate, formatPercent } from "@/components/app-shell/format";
import { AcceptedPanel } from "@/components/dashboard/accepted-panel";
import { buildTrend } from "@/components/dashboard/trend-model";
import { ExpiringList } from "@/components/dashboard/expiring-list";
import { RecentQuotes } from "@/components/dashboard/recent-quotes";
import { SetupChecklist } from "@/components/dashboard/setup-checklist";
import { FirstRunHero } from "@/components/dashboard/first-run";
import {
  APP_INSTALLED_COOKIE,
  SETUP_DISMISSED_COOKIE,
  setupProgress,
  type SetupDone,
} from "@/components/dashboard/setup-state";
import { toQuoteRowView } from "@/components/quotes/quote-row";
import { todayInTimeZone } from "@/lib/dates";
import { formatAmounts, formatMoney, quoteMoney, type CurrencyAmount } from "@/lib/money";
import {
  getAcceptedByMonth,
  getDashboardMetrics,
  getExpiringSoon,
  getRecentQuotes,
} from "@/services/dashboard";
import { getQuotesList } from "@/services/quotes";
import { getBrandingStatus, getSettings } from "@/services/settings";

export const dynamic = "force-dynamic";

const EXPIRING_SHOWN = 6;

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Dashboard" });
  return { title: t("title") };
}

export default async function DashboardPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const { isAdmin } = await requireSession(locale, pagePath(locale, ""));
  setRequestLocale(locale);
  const t = await getTranslations("Dashboard");

  const settings = await getSettings();
  const today = todayInTimeZone(settings.region.timezone);
  const money = settings.money;
  const [metrics, months, expiring, recent, branding, list, cookieStore] = await Promise.all([
    getDashboardMetrics({ today, timeZone: settings.region.timezone, currency: money.currency }),
    getAcceptedByMonth({ today, timeZone: settings.region.timezone, currency: money.currency }),
    getExpiringSoon(today, 7, 50),
    getRecentQuotes(6, today),
    getBrandingStatus(),
    // Status counts exactly as the quotes list filters them (drafts that have
    // expired count as expired there), so a KPI and its list always agree.
    getQuotesList({ today, pageSize: 1 }),
    cookies(),
  ]);
  const counts = list.statusCounts;

  const setupDone: SetupDone = {
    company: !settings.company.isDefault,
    logo: branding.logo === "db" || branding.logo === "file",
    firstQuote: metrics.totalQuotes > 0,
    install: cookieStore.get(APP_INSTALLED_COOKIE)?.value === "1",
  };
  // Its first steps are in Settings, which only administrators can open.
  const showChecklist =
    isAdmin &&
    cookieStore.get(SETUP_DISMISSED_COOKIE)?.value !== "1" && !setupProgress(setupDone).complete;
  const checklist = showChecklist ? <SetupChecklist done={setupDone} /> : null;
  const firstRun = metrics.totalQuotes === 0;

  const header = (
    <PageHeader
      title={t("title")}
      description={formatIsoDate(today, locale, "full")}
      actions={
        firstRun ? null : (
          <Button asChild className="hidden h-9 rounded-lg shadow-card sm:inline-flex">
            <Link href="/quotes/new">{t("newQuote")}</Link>
          </Button>
        )
      }
    />
  );

  if (firstRun) {
    return (
      <PageContainer className="space-y-6">
        {header}
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <FirstRunHero showCompanyLink={isAdmin && !setupDone.company} />
          {checklist}
        </div>
      </PageContainer>
    );
  }

  const rate = metrics.acceptanceRate90d;
  const rows = recent.map((row) => toQuoteRowView(row, { today, money, locale }));
  // One large figure; amounts in other currencies go beside it.
  const figure = (amounts: CurrencyAmount[]) => ({
    value: formatAmounts(amounts.slice(0, 1), money),
    more: amounts.length > 1 ? `+ ${formatAmounts(amounts.slice(1), money)}` : undefined,
  });

  return (
    <PageContainer className="space-y-6">
      {header}

      {/* DOM order = phone order (the figures, then to-dos, then recent quotes),
          so focus order matches what is shown; on lg+ the to-dos sit beside. */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <AcceptedPanel
          title={t("accepted.title")}
          {...figure(metrics.acceptedThisMonth)}
          context={
            <>
              {t("accepted.count", { count: metrics.acceptedThisMonthCount })}
              {metrics.acceptedLastMonth.length > 0 ? (
                <>
                  <span aria-hidden="true"> · </span>
                  {t("accepted.lastMonth", { amount: formatAmounts(metrics.acceptedLastMonth, money) })}
                </>
              ) : null}
            </>
          }
          trend={buildTrend(months, { locale, money, otherCurrencies: metrics.otherCurrencies })}
          figuresLabel={t("kpi.label")}
          figures={[
            {
              href: "/quotes?status=sent",
              label: t("kpi.openPipeline"),
              ...figure(metrics.openPipeline),
              hint: t("kpi.openPipelineHint", { count: metrics.openCount }),
            },
            {
              href: "/quotes?status=accepted",
              label: t("kpi.acceptanceRate"),
              value: rate === null ? "—" : formatPercent(rate, locale),
              hint: rate === null ? t("kpi.acceptanceRateEmpty") : t("kpi.acceptanceRateHint"),
            },
            { href: "/quotes?status=draft", label: t("kpi.drafts"), value: counts.draft },
            { href: "/quotes?status=expired", label: t("kpi.expired"), value: counts.expired },
          ]}
          className="lg:col-start-1"
        />
        <div className="space-y-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          {checklist}
          <ExpiringList
            total={expiring.length}
            items={expiring.slice(0, EXPIRING_SHOWN).map((q) => ({
              id: q.id,
              number: q.quotationNumber,
              customerName: q.customer?.companyName?.trim() || null,
              total: formatMoney(q.totalAmount, quoteMoney(q.currency, money)),
              daysLeft: q.daysLeft,
            }))}
          />
        </div>
        <RecentQuotes rows={rows} className="lg:col-start-1" />
      </div>
    </PageContainer>
  );
}
