// Presentation model for the dashboard's "accepted per month" chart. Built on
// the server, so money follows the business settings and month names the UI
// language.

import { formatMoney, type MoneyFormat } from "@/lib/money";

export type TrendBar = {
  /** YYYY-MM */
  month: string;
  /** under the bar: "11月" / "Nov" */
  label: string;
  /** in the readout: "2026年11月" / "November 2026" */
  name: string;
  /** formatted money */
  amount: string;
  count: number;
  /** bar height as a share of the top gridline, 0–1 */
  ratio: number;
  /** the month of today */
  current: boolean;
};

export type TrendTick = { ratio: number; label: string };

export type TrendModel = {
  bars: TrendBar[];
  /** gridlines from the baseline up; none when every month is zero */
  ticks: TrendTick[];
  /** formatted sum of all months */
  total: string;
  /** the currency it counts, when there are quotes in others too */
  currency: string | null;
};

/** The smallest 1, 2, 2.5 or 5 × 10ⁿ that is ≥ `value`: a round number for the top gridline. */
export function niceCeil(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  let exponent = Math.floor(Math.log10(value));
  // log10 can land a hair off at exact powers of ten.
  while (10 ** (exponent + 1) <= value) exponent += 1;
  while (10 ** exponent > value) exponent -= 1;
  const base = 10 ** exponent;
  for (const step of [1, 2, 2.5, 5]) {
    if (value <= step * base) return step * base;
  }
  return 10 * base;
}

export function buildTrend(
  months: readonly { month: string; value: number; count: number }[],
  {
    locale,
    money,
    otherCurrencies = false,
  }: { locale: string; money: MoneyFormat; otherCurrencies?: boolean }
): TrendModel {
  const label = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  const name = new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", timeZone: "UTC" });
  const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });

  // Amounts are cents; the axis is in whole currency units so its steps are round.
  const top = niceCeil(Math.max(0, ...months.map((m) => m.value)) / 100) * 100;
  const total = months.reduce((sum, m) => sum + m.value, 0);

  return {
    bars: months.map((m, index) => {
      const date = new Date(`${m.month}-01T00:00:00Z`);
      return {
        month: m.month,
        label: label.format(date),
        name: name.format(date),
        amount: formatMoney(m.value, money),
        count: m.count,
        ratio: top > 0 ? Math.min(Math.max(m.value / top, 0), 1) : 0,
        current: index === months.length - 1,
      };
    }),
    ticks:
      top > 0 ? [0, 0.5, 1].map((ratio) => ({ ratio, label: compact.format((top * ratio) / 100) })) : [],
    total: formatMoney(total, money),
    currency: otherCurrencies ? money.currency : null,
  };
}
