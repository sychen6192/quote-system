import "server-only";
import { isNull, sql, type SQL } from "drizzle-orm";
import { db, type Database } from "@/db";
import { quotations } from "@/db/schema";
import type { CurrencyAmount } from "@/lib/money";
import { SETTINGS_DEFAULTS } from "@/lib/settings/merge";
import { getSettingsProvenance } from "@/services/settings";

/** A quote's currency in SQL; a quote without one is in the `configured` currency. */
export function quoteCurrencySql(configured: string): SQL<string> {
  return sql<string>`coalesce(${quotations.currency}, ${configured})`;
}

/** Sums per currency in the order they are shown: the configured one first. */
export function sortAmounts(amounts: CurrencyAmount[], configured: string): CurrencyAmount[] {
  return [...amounts].sort(
    (a, b) =>
      Number(b.currency === configured) - Number(a.currency === configured) ||
      (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0)
  );
}

/**
 * Writes the configured currency on quotes that have none, which are the ones
 * saved while all quotes shared one. Runs at every start and before Settings
 * changes the currency, so that never changes what an existing quote says.
 */
export async function recordQuoteCurrencies(
  executor: Pick<Database, "update"> = db
): Promise<void> {
  const { env, stored, storeUnavailable } = await getSettingsProvenance();
  // What was configured is unknown: leave them alone rather than guess.
  if (storeUnavailable) return;
  const currency =
    stored.money?.currency ?? env.money?.currency ?? SETTINGS_DEFAULTS.money.currency;
  await executor.update(quotations).set({ currency }).where(isNull(quotations.currency));
}
