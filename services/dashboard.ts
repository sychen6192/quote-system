import "server-only";
import { db } from "@/db";
import { customers, quotations } from "@/db/schema";
import { and, asc, desc, gte, lte, sql, type SQL } from "drizzle-orm";
import {
  addDaysIso,
  daysUntil,
  isIsoDate,
  isValidTimeZone,
  shiftMonth,
  startOfMonthIso,
} from "@/lib/dates";
import type { CurrencyAmount } from "@/lib/money";
import { displayStatus, type DisplayStatus } from "@/lib/status";
import { quoteCurrencySql, sortAmounts } from "@/services/quote-currency";
import { getSettings } from "@/services/settings";
import { resolveToday, rowsOf } from "@/services/quotes";

export type DashboardMetrics = {
  /** sent and not expired */
  openPipeline: CurrencyAmount[];
  openCount: number;
  /** accepted, decided (or, for legacy rows, issued) this month */
  acceptedThisMonth: CurrencyAmount[];
  acceptedThisMonthCount: number;
  /** the same for the whole month before */
  acceptedLastMonth: CurrencyAmount[];
  /** accepted / (accepted + rejected) decided in the last 90 days, 0–1; null when none */
  acceptanceRate90d: number | null;
  draftCount: number;
  expiredCount: number;
  totalQuotes: number;
  /** distinct normalised company names that have at least one quote */
  totalCustomers: number;
  /** some quotes are in another currency than the configured one */
  otherCurrencies: boolean;
};

export type DashboardMetricsOptions = {
  /** YYYY-MM-DD in the business timezone */
  today?: string;
  /** YYYY-MM-01; defaults to the month of `today` */
  monthStart?: string;
  /** the configured currency, listed first; defaults to settings */
  currency?: string;
  /** IANA zone for converting decided_at; defaults to settings */
  timeZone?: string;
};

// The calendar day a quote was accepted or rejected, in the business
// timezone. decided_at is UTC wall time (timestamp without time zone); legacy
// accepted/rejected rows have none, so fall back to the issue date.
function decidedOnSql(timeZone: string) {
  return sql`coalesce((${quotations.decidedAt} at time zone 'UTC' at time zone ${timeZone})::date, ${quotations.issuedDate})`;
}

/** All KPIs in one query: FILTER aggregates, one row per currency. */
export async function getDashboardMetrics(
  options: DashboardMetricsOptions = {}
): Promise<DashboardMetrics> {
  const today = await resolveToday(options.today);
  const monthStart = isIsoDate(options.monthStart) ? options.monthStart : startOfMonthIso(today);
  const lastMonthStart = `${shiftMonth(monthStart, -1)}-01`;
  const currency = options.currency ?? (await getSettings()).money.currency;
  const zone =
    options.timeZone ?? (await getSettings()).region.timezone;
  const timeZone = isValidTimeZone(zone) ? zone : "UTC";
  const since90 = addDaysIso(today, -90);

  const status = sql`coalesce(${quotations.status}, 'draft')`;
  const decidedOn = decidedOnSql(timeZone);
  const open = sql`${status} = 'sent' and ${quotations.validUntil} >= ${today}`;
  const acceptedThisMonth = sql`${status} = 'accepted' and ${decidedOn} >= ${monthStart} and ${decidedOn} <= ${today}`;
  const acceptedLastMonth = sql`${status} = 'accepted' and ${decidedOn} >= ${lastMonthStart} and ${decidedOn} < ${monthStart}`;
  const decided90 = sql`${status} in ('accepted', 'rejected') and ${decidedOn} >= ${since90} and ${decidedOn} <= ${today}`;
  const count = (condition: SQL) => sql<number>`count(*) filter (where ${condition})`.mapWith(Number);
  const amount = (condition: SQL) =>
    sql<number>`coalesce(sum(${quotations.totalAmount}) filter (where ${condition}), 0)`.mapWith(Number);

  const rows = await db
    .select({
      currency: quoteCurrencySql(currency),
      openPipeline: amount(open),
      openCount: count(open),
      acceptedThisMonth: amount(acceptedThisMonth),
      acceptedThisMonthCount: count(acceptedThisMonth),
      acceptedLastMonth: amount(acceptedLastMonth),
      accepted90: count(sql`${decided90} and ${status} = 'accepted'`),
      decided90: count(decided90),
      draftCount: count(sql`${status} = 'draft'`),
      expiredCount: count(sql`${status} in ('draft', 'sent') and ${quotations.validUntil} < ${today}`),
      totalQuotes: sql<number>`count(*)`.mapWith(Number),
      // The same in every row.
      totalCustomers: sql<number>`(
        select count(distinct lower(btrim(c.company_name)))
        from ${customers} c
        where btrim(c.company_name) <> ''
          and exists (select 1 from ${quotations} q where q.customer_id = c.id)
      )`.mapWith(Number),
    })
    .from(quotations)
    .groupBy(sql`1`);

  type Row = (typeof rows)[number];
  type Figure = Exclude<keyof Row, "currency">;
  const sum = (key: Figure) => rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
  const amounts = (key: Figure) =>
    sortAmounts(
      rows
        .map((row) => ({ currency: row.currency, amount: Number(row[key] ?? 0) }))
        .filter((entry) => entry.amount !== 0),
      currency
    );
  return {
    openPipeline: amounts("openPipeline"),
    openCount: sum("openCount"),
    acceptedThisMonth: amounts("acceptedThisMonth"),
    acceptedThisMonthCount: sum("acceptedThisMonthCount"),
    acceptedLastMonth: amounts("acceptedLastMonth"),
    acceptanceRate90d: sum("decided90") > 0 ? sum("accepted90") / sum("decided90") : null,
    draftCount: sum("draftCount"),
    expiredCount: sum("expiredCount"),
    totalQuotes: sum("totalQuotes"),
    totalCustomers: Number(rows[0]?.totalCustomers ?? 0),
    otherCurrencies: rows.some((row) => row.currency !== currency),
  };
}

export type MonthlyTotal = {
  /** YYYY-MM in the business timezone */
  month: string;
  /** cents */
  value: number;
  count: number;
};

const DEFAULT_TREND_MONTHS = 12;
const MAX_TREND_MONTHS = 36;

/**
 * Accepted quotes per month, oldest first: `months` entries ending with the
 * month of `today`, zero where nothing was accepted. A quote counts in the
 * month it was accepted, by the same rule as "accepted this month" above.
 * Only quotes in the configured currency: others have no height on one scale.
 */
export async function getAcceptedByMonth(
  options: Omit<DashboardMetricsOptions, "monthStart"> & { months?: number } = {}
): Promise<MonthlyTotal[]> {
  const today = await resolveToday(options.today);
  const currency = options.currency ?? (await getSettings()).money.currency;
  const zone = options.timeZone ?? (await getSettings()).region.timezone;
  const timeZone = isValidTimeZone(zone) ? zone : "UTC";
  const length = Math.min(
    Math.max(Math.trunc(options.months ?? DEFAULT_TREND_MONTHS) || DEFAULT_TREND_MONTHS, 1),
    MAX_TREND_MONTHS
  );
  const months = Array.from({ length }, (_, i) => shiftMonth(today, i - (length - 1)));
  const decidedOn = decidedOnSql(timeZone);

  const rows = rowsOf(
    await db.execute(sql`
      select to_char(${decidedOn}, 'YYYY-MM') as month,
        coalesce(sum(${quotations.totalAmount}), 0) as value,
        count(*) as count
      from ${quotations}
      where coalesce(${quotations.status}, 'draft') = 'accepted'
        and ${quoteCurrencySql(currency)} = ${currency}
        and ${decidedOn} >= ${`${months[0]}-01`}
        and ${decidedOn} <= ${today}
      group by 1`)
  );
  const byMonth = new Map(rows.map((row) => [String(row.month), row]));
  return months.map((month) => {
    const row = byMonth.get(month);
    return { month, value: Number(row?.value ?? 0) || 0, count: Number(row?.count ?? 0) || 0 };
  });
}

function withDisplayStatus<T extends { status: string | null; validUntil: string }>(
  rows: T[],
  today: string
): (T & { displayStatus: DisplayStatus })[] {
  return rows.map((row) => ({
    ...row,
    displayStatus: displayStatus(row.status, row.validUntil, today),
  }));
}

function clampLimit(limit: number, fallback: number): number {
  const n = Math.trunc(limit);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 50) : fallback;
}

export async function getRecentQuotes(limit = 5, today?: string) {
  const day = await resolveToday(today);
  const rows = await db.query.quotations.findMany({
    with: { customer: true },
    // Plain desc on the NOT NULL column: a backward scan of
    // quotations_created_at_idx that stops after `limit` rows (the customer
    // lookup then runs only for those, not for every quote).
    orderBy: [desc(quotations.createdAt), desc(quotations.id)],
    limit: clampLimit(limit, 5),
  });
  return withDisplayStatus(rows, day);
}

/** Open (draft/sent) quotes whose validity ends within `days` days, soonest first. */
export async function getExpiringSoon(today?: string, days = 7, limit = 10) {
  const day = await resolveToday(today);
  const until = addDaysIso(day, Math.max(0, Math.trunc(days) || 0));
  const rows = await db.query.quotations.findMany({
    where: and(
      sql`coalesce(${quotations.status}, 'draft') in ('draft', 'sent')`,
      gte(quotations.validUntil, day),
      lte(quotations.validUntil, until)
    ),
    with: { customer: true },
    orderBy: [asc(quotations.validUntil), asc(quotations.id)],
    limit: clampLimit(limit, 10),
  });
  return withDisplayStatus(rows, day).map((row) => ({
    ...row,
    daysLeft: daysUntil(row.validUntil, day),
  }));
}

export type RecentQuote = Awaited<ReturnType<typeof getRecentQuotes>>[number];
export type ExpiringQuote = Awaited<ReturnType<typeof getExpiringSoon>>[number];
