import "server-only";
import { db } from "@/db";
import { quotationItems, quotations } from "@/db/schema";
import { sql, type SQL } from "drizzle-orm";
import { normalizeSearchQuery } from "@/lib/search-query";
import { escapeLike, rowsOf } from "@/services/quotes";
import { getSettings } from "@/services/settings";

export type ProductOption = {
  productName: string;
  description: string | null;
  unit: string | null;
  /** cents; null when it was only ever quoted in other currencies */
  unitPrice: number | null;
  isTaxable: boolean;
};

export type ProductOptionsQuery = {
  /** the currency of the quote being written; defaults to the configured one */
  currency?: string;
  limit?: number;
};

function toOption(row: Record<string, unknown>): ProductOption {
  return {
    productName: String(row.product_name ?? ""),
    description: typeof row.description === "string" ? row.description : null,
    unit: typeof row.unit === "string" ? row.unit : null,
    unitPrice: row.unit_price == null ? null : Number(row.unit_price),
    isTaxable: row.is_taxable !== false,
  };
}

function clampLimit(limit: number | undefined): number {
  return Math.min(Math.max(Math.trunc(limit ?? 8) || 8, 1), 50);
}

/**
 * One line per normalised product name: the newest in `currency`, or else the
 * newest of all without its price, which would be wrong in another currency.
 */
async function latestPerProduct(match: SQL | undefined, currency: string | undefined): Promise<SQL> {
  const configured = (await getSettings()).money.currency;
  const inCurrency = sql`coalesce(q.currency, ${configured}) = ${currency || configured}`;
  return sql`
    select distinct on (lower(btrim(i.product_name)))
      i.id, i.product_name, i.description, i.unit, i.is_taxable,
      case when ${inCurrency} then i.unit_price end as unit_price
    from ${quotationItems} i
    join ${quotations} q on q.id = i.quotation_id
    where btrim(i.product_name) <> ''
      ${match ? sql`and ${match}` : sql``}
    order by lower(btrim(i.product_name)), (${inCurrency}) desc, i.id desc`;
}

/**
 * Item suggestions from past quotes: the newest line per normalised product
 * name, names starting with `q` first.
 */
export async function searchProductOptions(
  q: string,
  { currency, limit }: ProductOptionsQuery = {}
): Promise<ProductOption[]> {
  const term = normalizeSearchQuery(q);
  if (!term) return [];
  const escaped = escapeLike(term);
  const latest = await latestPerProduct(sql`i.product_name ilike ${`%${escaped}%`}`, currency);
  const rows = rowsOf(
    await db.execute(sql`
      select * from (${latest}) latest
      order by (latest.product_name ilike ${`${escaped}%`}) desc, latest.id desc
      limit ${clampLimit(limit)}`)
  );
  return rows.map(toOption);
}

/**
 * The items used most recently (newest line per normalised name), for the
 * quote form's item list before anything is typed.
 */
export async function recentProductOptions({
  currency,
  limit,
}: ProductOptionsQuery = {}): Promise<ProductOption[]> {
  const latest = await latestPerProduct(undefined, currency);
  const rows = rowsOf(
    await db.execute(sql`
      select * from (${latest}) latest
      order by latest.id desc
      limit ${clampLimit(limit)}`)
  );
  return rows.map(toOption);
}
