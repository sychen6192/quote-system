import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { products, quotationItems, quotations } from "@/db/schema";
import { normalizeSearchQuery } from "@/lib/search-query";
import { escapeLike, rowsOf } from "@/services/quotes";
import { getSettings } from "@/services/settings";

// What the quote form suggests for a line: the price list first, then what
// past quotes have that is not in it.

export type ProductOption = {
  /** "list": from the price list; "past": from an earlier quote */
  source: "list" | "past";
  productName: string;
  description: string | null;
  unit: string | null;
  /** cents; null without a price in the quote's currency */
  unitPrice: number | null;
  isTaxable: boolean;
};

export type ProductOptionsQuery = {
  /** the currency of the quote being written; defaults to the configured one */
  currency?: string;
};

const LIST_LIMIT = 20;
const PAST_LIMIT = 8;

const toOption =
  (source: ProductOption["source"]) =>
  (row: Record<string, unknown>): ProductOption => ({
    source,
    productName: String(row.product_name ?? ""),
    description: typeof row.description === "string" ? row.description : null,
    unit: typeof row.unit === "string" ? row.unit : null,
    unitPrice: row.unit_price == null ? null : Number(row.unit_price),
    isTaxable: row.is_taxable !== false,
  });

/**
 * One line per product and description of the price list: the one in
 * `currency`, or else another without its price, which would be wrong.
 */
function listed(match: SQL | undefined, currency: string): SQL {
  const inCurrency = sql`p.currency = ${currency}`;
  return sql`
    select distinct on (lower(btrim(p.name)), lower(btrim(coalesce(p.description, ''))))
      p.id, p.name as product_name, p.description, p.unit, p.is_taxable,
      case when ${inCurrency} then p.unit_price end as unit_price
    from ${products} p
    ${match ? sql`where ${match}` : sql``}
    order by lower(btrim(p.name)), lower(btrim(coalesce(p.description, ''))), (${inCurrency}) desc, p.id`;
}

/**
 * One line per product name that was quoted and is not in the price list: the
 * newest in `currency`, or else the newest of all without its price.
 */
function quoted(match: SQL | undefined, currency: string, configured: string): SQL {
  const inCurrency = sql`coalesce(q.currency, ${configured}) = ${currency}`;
  return sql`
    select distinct on (lower(btrim(i.product_name)))
      i.id, i.product_name, i.description, i.unit, i.is_taxable,
      case when ${inCurrency} then i.unit_price end as unit_price
    from ${quotationItems} i
    join ${quotations} q on q.id = i.quotation_id
    where btrim(i.product_name) <> ''
      and not exists (select 1 from ${products} p where lower(btrim(p.name)) = lower(btrim(i.product_name)))
      ${match ? sql`and ${match}` : sql``}
    order by lower(btrim(i.product_name)), (${inCurrency}) desc, i.id desc`;
}

async function options(fromList: SQL, fromQuotes: SQL): Promise<ProductOption[]> {
  const [list, past] = await Promise.all([db.execute(fromList), db.execute(fromQuotes)]);
  return [...rowsOf(list).map(toOption("list")), ...rowsOf(past).map(toOption("past"))];
}

/** Products and past lines with `q` in their name (or, in the price list, description). */
export async function searchProductOptions(
  q: string,
  { currency }: ProductOptionsQuery = {}
): Promise<ProductOption[]> {
  const term = normalizeSearchQuery(q);
  if (!term) return [];
  const configured = (await getSettings()).money.currency;
  const inside = `%${escapeLike(term)}%`;
  const atStart = `${escapeLike(term)}%`;
  return options(
    sql`
      select * from (${listed(sql`(p.name ilike ${inside} or p.description ilike ${inside})`, currency || configured)}) l
      order by (l.product_name ilike ${atStart}) desc, (l.product_name ilike ${inside}) desc,
        lower(l.product_name), lower(coalesce(l.description, ''))
      limit ${LIST_LIMIT}`,
    sql`
      select * from (${quoted(sql`i.product_name ilike ${inside}`, currency || configured, configured)}) l
      order by (l.product_name ilike ${atStart}) desc, l.id desc
      limit ${PAST_LIMIT}`
  );
}

/** What the item field offers before anything is typed: the last used first. */
export async function recentProductOptions({ currency }: ProductOptionsQuery = {}): Promise<ProductOption[]> {
  const configured = (await getSettings()).money.currency;
  return options(
    sql`
      select l.* from (${listed(undefined, currency || configured)}) l
      order by (
          select max(i.id) from ${quotationItems} i
          where lower(btrim(i.product_name)) = lower(btrim(l.product_name))
        ) desc nulls last, lower(l.product_name), lower(coalesce(l.description, ''))
      limit ${LIST_LIMIT}`,
    sql`
      select * from (${quoted(undefined, currency || configured, configured)}) l
      order by l.id desc
      limit ${PAST_LIMIT}`
  );
}
