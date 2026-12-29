import "server-only";
import { asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { products } from "@/db/schema";
import { toCents } from "@/lib/money";
import type { ProductData, ProductImportRow } from "@/lib/schemas/product";
import { normalizeSearchQuery } from "@/lib/search-query";
import { escapeLike, paginate, rowsOf } from "@/services/quotes";

// The price list. A product is known by its name, description and currency
// (products_identity_unique): the same screw in two sizes is two products, and
// something sold in two currencies is listed once for each.

type Executor = Pick<typeof db, "select" | "insert" | "delete" | "execute">;

export type Product = {
  id: number;
  name: string;
  description: string | null;
  unit: string | null;
  /** cents; null: no fixed price */
  unitPrice: number | null;
  currency: string;
  isTaxable: boolean;
};

const PRODUCT_FIELDS = {
  id: products.id,
  name: products.name,
  description: products.description,
  unit: products.unit,
  unitPrice: products.unitPrice,
  currency: products.currency,
  isTaxable: products.isTaxable,
};

const BY_NAME: SQL[] = [
  sql`lower(${products.name})`,
  sql`lower(coalesce(${products.description}, ''))`,
  asc(products.currency),
];

const PAGE_SIZE = 50;

export type PriceList = {
  data: Product[];
  metadata: { total: number; page: number; pageSize: number; totalPages: number };
};

/** A page of the list, by name; `q` is looked for in names and descriptions. */
export async function getPriceList({ q = "", page = 1 }: { q?: string; page?: number } = {}): Promise<PriceList> {
  const term = normalizeSearchQuery(q);
  const pattern = `%${escapeLike(term)}%`;
  const where = term ? or(ilike(products.name, pattern), ilike(products.description, pattern)) : undefined;
  const total = await db.$count(products, where);
  const { page: current, totalPages, offset } = paginate(page, total, PAGE_SIZE);
  const data = total
    ? await db
        .select(PRODUCT_FIELDS)
        .from(products)
        .where(where)
        // Names that start with it first.
        .orderBy(...(term ? [desc(ilike(products.name, `${escapeLike(term)}%`))] : []), ...BY_NAME)
        .limit(PAGE_SIZE)
        .offset(offset)
    : [];
  return { data, metadata: { total, page: current, pageSize: PAGE_SIZE, totalPages } };
}

/** The whole list, by name, for the CSV export. */
export async function getAllProducts(): Promise<Product[]> {
  return db.select(PRODUCT_FIELDS).from(products).orderBy(...BY_NAME);
}

/** What a product's form holds, as columns. */
export function productValues(data: ProductData) {
  return {
    name: data.name,
    description: data.description || null,
    unit: data.unit || null,
    unitPrice: data.unitPrice === null ? null : toCents(data.unitPrice),
    currency: data.currency,
    isTaxable: data.isTaxable,
  };
}

// --- Import ------------------------------------------------------------------

/** What an import does with a line; "duplicate" and "ambiguous" are left out. */
export type ImportOutcome = "new" | "changed" | "same" | "duplicate" | "ambiguous";

export type ImportLine = {
  row: number;
  outcome: ImportOutcome;
  /** the price in the list so far, in cents, when it changes */
  oldPrice?: number | null;
};

type Keys = { nameKey: string; descriptionKey: string };
type Listed = Product & Keys;
type Line = ProductImportRow & Keys;

type PlannedLine = ImportLine & {
  /** the product to change */
  id?: number;
  values: Omit<Product, "id">;
};

const CHANGEABLE = ["name", "description", "unit", "unitPrice", "isTaxable"] as const;

/**
 * Compares imported lines with the products that have their names. A line is
 * the product with the same name, description and currency, or the only one of
 * that name when that has no description yet: any other description may be
 * another size, whose price must not be overwritten. Columns the table does
 * not have keep what is in the list.
 */
export function planImport(lines: Line[], listed: Listed[]): PlannedLine[] {
  const group = ({ nameKey, currency }: { nameKey: string; currency: string }) => `${currency} ${nameKey}`;
  const byName = new Map<string, Listed[]>();
  for (const product of listed) byName.set(group(product), [...(byName.get(group(product)) ?? []), product]);
  const inFile = new Map<string, number>();
  for (const line of lines) inFile.set(group(line), (inFile.get(group(line)) ?? 0) + 1);

  const seen = new Set<string>();
  return lines.map((line) => {
    const candidates = byName.get(group(line)) ?? [];
    const same =
      line.description === undefined
        ? candidates
        : candidates.filter(({ descriptionKey }) => descriptionKey === line.descriptionKey);
    const undescribed =
      candidates.length === 1 && !candidates[0].description && inFile.get(group(line)) === 1 ? candidates : [];
    const matches = same.length > 0 ? same : undescribed;
    const current = matches[0];

    const values = {
      name: line.name,
      description: line.description === undefined ? (current?.description ?? null) : line.description || null,
      unit: line.unit === undefined ? (current?.unit ?? null) : line.unit || null,
      unitPrice:
        line.unitPrice === undefined
          ? (current?.unitPrice ?? null)
          : line.unitPrice === null
            ? null
            : toCents(line.unitPrice),
      currency: line.currency,
      isTaxable: line.isTaxable ?? current?.isTaxable ?? true,
    };
    const planned = (outcome: ImportOutcome): PlannedLine => ({ row: line.row, outcome, values });

    const key = `${group(line)}\u0000${line.description === undefined ? "" : line.descriptionKey}`;
    if (seen.has(key)) return planned("duplicate");
    seen.add(key);
    if (!current) return planned("new");
    if (matches.length > 1) return planned("ambiguous");
    if (CHANGEABLE.every((field) => values[field] === current[field])) return planned("same");
    return {
      ...planned("changed"),
      id: current.id,
      ...(values.unitPrice === current.unitPrice ? {} : { oldPrice: current.unitPrice }),
    };
  });
}

/** Names and descriptions as the database compares them, which JavaScript need not do the same way. */
async function withKeys(executor: Executor, rows: ProductImportRow[]): Promise<Line[]> {
  const texts = JSON.stringify(rows.map(({ name, description }) => [name, description ?? ""]));
  const keys = rowsOf(
    await executor.execute(sql`
      select lower(btrim(line ->> 0)) as name_key, md5(lower(btrim(line ->> 1))) as description_key
      from jsonb_array_elements(${texts}::jsonb) with ordinality as t(line, position)
      order by position`)
  );
  return rows.map((row, index) => ({
    ...row,
    nameKey: String(keys[index].name_key),
    descriptionKey: String(keys[index].description_key),
  }));
}

async function plan(executor: Executor, rows: ProductImportRow[]): Promise<PlannedLine[]> {
  const lines = await withKeys(executor, rows);
  const nameKey = sql<string>`lower(btrim(${products.name}))`;
  const listed = await executor
    .select({
      ...PRODUCT_FIELDS,
      nameKey,
      descriptionKey: sql<string>`md5(lower(btrim(coalesce(${products.description}, ''))))`,
    })
    .from(products)
    .where(inArray(nameKey, [...new Set(lines.map((line) => line.nameKey))]))
    .orderBy(products.id);
  return planImport(lines, listed);
}

const report = (planned: PlannedLine[]): ImportLine[] =>
  planned.map(({ row, outcome, oldPrice }) => ({ row, outcome, ...(oldPrice === undefined ? {} : { oldPrice }) }));

/** What importProducts would do. */
export async function previewImport(rows: ProductImportRow[]): Promise<ImportLine[]> {
  return report(await plan(db, rows));
}

/** Adds new products and changes the ones the list has; nothing is removed. */
export async function importProducts(rows: ProductImportRow[]): Promise<ImportLine[]> {
  return db.transaction(async (tx) => {
    // Nobody adds one of these between comparing and writing.
    await tx.execute(sql`lock table ${products} in share row exclusive mode`);
    const planned = await plan(tx, rows);

    const changed = planned.filter(({ outcome }) => outcome === "changed");
    if (changed.length > 0) {
      const data = JSON.stringify(
        changed.map(({ id, values }) => ({
          id,
          name: values.name,
          description: values.description,
          unit: values.unit,
          unit_price: values.unitPrice,
          is_taxable: values.isTaxable,
        }))
      );
      await tx.execute(sql`
        update ${products} p
        set name = r.name, description = r.description, unit = r.unit, unit_price = r.unit_price,
          is_taxable = r.is_taxable, updated_at = now()
        from jsonb_to_recordset(${data}::jsonb)
          as r(id int, name text, description text, unit text, unit_price bigint, is_taxable boolean)
        where p.id = r.id`);
    }
    const added = planned.filter(({ outcome }) => outcome === "new").map(({ values }) => values);
    if (added.length > 0) await tx.insert(products).values(added);
    return report(planned);
  });
}

export async function deleteAllProducts(): Promise<number> {
  return (await db.delete(products).returning({ id: products.id })).length;
}

/** False when there is no such product any more. */
export async function deleteProduct(id: number): Promise<boolean> {
  return (await db.delete(products).where(eq(products.id, id)).returning({ id: products.id })).length > 0;
}
