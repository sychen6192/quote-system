// The price list and what it does for the quote form's suggestions, against a
// real, migrated Postgres. Skipped unless TEST_DATABASE_URL is set.
// WARNING: empties the quote tables and the price list in that database.
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth/guard", () => jest.requireActual("../../helpers/guard").guardMock());
jest.mock("@/services/settings", () => ({ getSettings: jest.fn() }));

import { sql } from "drizzle-orm";
import { createQuote } from "@/actions/create-quote";
import { clearPriceList, importProductRows, previewProductRows, removeProduct, saveProduct } from "@/actions/products";
import { db } from "@/db";
import { products } from "@/db/schema";
import type { ProductImportRow } from "@/lib/schemas/product";
import { getAllProducts, getPriceList, importProducts } from "@/services/price-list";
import { recentProductOptions, searchProductOptions } from "@/services/products";
import { getSettings } from "@/services/settings";
import { describeDb, useTestDatabase } from "../../helpers/test-database";
import { testSettings } from "../actions/helpers";

const product = (overrides: Record<string, unknown> = {}) => ({
  name: "Bolt",
  description: "M3",
  unit: "pcs",
  unitPrice: "2.5",
  currency: "TWD",
  isTaxable: true,
  ...overrides,
});

async function add(overrides: Record<string, unknown> = {}): Promise<number> {
  const result = await saveProduct(product(overrides));
  if (!result.success) throw new Error(JSON.stringify(result));
  return result.id!;
}

async function quote(items: Record<string, unknown>[], overrides: Record<string, unknown> = {}) {
  const result = await createQuote({
    companyName: "Acme Corp",
    issuedDate: "2026-10-09",
    validUntil: "2026-11-08",
    salesperson: "Alice",
    taxRate: 5,
    items: items.map((item) => ({ quantity: 1, isTaxable: true, ...item })),
    ...overrides,
  });
  if (!result.success) throw new Error(JSON.stringify(result));
}

const row = (n: number, name: string, overrides: Partial<ProductImportRow> = {}): ProductImportRow => ({
  row: n,
  name,
  currency: "TWD",
  ...overrides,
});

const prices = async () =>
  (await getAllProducts()).map((p) => [p.name, p.description, p.currency, p.unitPrice] as const);

describeDb("the price list", () => {
  useTestDatabase();

  beforeEach(async () => {
    (getSettings as jest.Mock).mockResolvedValue(testSettings());
    await db.execute(
      sql`truncate products, quote_events, quotation_items, quotations, customers, quote_counters restart identity cascade`
    );
  });

  describe("one product at a time", () => {
    it("adds, changes and removes", async () => {
      const id = await add({ description: "", unit: " " });
      expect((await getAllProducts())[0]).toEqual({
        id,
        name: "Bolt",
        description: null,
        unit: null,
        unitPrice: 250,
        currency: "TWD",
        isTaxable: true,
      });
      expect(await saveProduct(product({ unitPrice: "", isTaxable: false }), id)).toEqual({ success: true, id });
      expect((await getAllProducts())[0]).toMatchObject({ description: "M3", unitPrice: null, isTaxable: false });
      expect(await removeProduct(id)).toEqual({ success: true });
      expect(await getAllProducts()).toEqual([]);
      expect(await removeProduct(id)).toMatchObject({ code: "NOT_FOUND" });
      expect(await saveProduct(product(), id)).toMatchObject({ code: "NOT_FOUND" });
    });

    it("lists a product once per description and currency", async () => {
      const id = await add();
      const taken = { success: false, code: "VALIDATION", fieldErrors: { name: ["productTaken"] } };
      expect(await saveProduct(product({ name: " BOLT ", description: "m3", unitPrice: 9 }))).toEqual(taken);
      await add({ description: "M4" });
      await add({ currency: "USD" });
      expect(await saveProduct(product({ description: "M4" }), id)).toEqual(taken);
      // The longest description there can be, which no plain index would take.
      await add({ description: "說".repeat(2000) });
      expect(await getAllProducts()).toHaveLength(4);
    });

    it("empties the list", async () => {
      await add();
      await add({ name: "Nut" });
      expect(await clearPriceList()).toEqual({ success: true });
      expect(await getAllProducts()).toEqual([]);
    });
  });

  describe("getPriceList", () => {
    it("finds names and descriptions, names that start with it first", async () => {
      await add({ name: "Zinc bolt", description: "" });
      await add({ name: "bolt", description: "100%_steel" });
      await add({ name: "Nut", description: "for a bolt" });
      await add({ name: "Washer", description: "" });
      const names = async (q?: string) => (await getPriceList({ q })).data.map(({ name }) => name);
      expect(await names()).toEqual(["bolt", "Nut", "Washer", "Zinc bolt"]);
      expect(await names(" BOLT ")).toEqual(["bolt", "Nut", "Zinc bolt"]);
      expect(await names("%_s")).toEqual(["bolt"]);
      expect(await names("\u0000")).toHaveLength(4);
      expect((await getPriceList({ q: "nothing" })).metadata).toMatchObject({ total: 0, page: 1, totalPages: 1 });
    });

    it("comes in pages of 50", async () => {
      const rows = Array.from({ length: 120 }, (_, i) => row(i + 1, `Item ${String(i).padStart(3, "0")}`));
      await importProducts(rows);
      const last = await getPriceList({ page: 99 });
      expect(last.metadata).toEqual({ total: 120, page: 3, pageSize: 50, totalPages: 3 });
      expect(last.data[0].name).toBe("Item 100");
      expect(last.data).toHaveLength(20);
    });
  });

  describe("importing", () => {
    it("adds what is new and changes what is not", async () => {
      await add({ unitPrice: 2 });
      await add({ name: "Nut", description: "", unitPrice: 1, unit: "pcs", isTaxable: false });
      await add({ name: "Washer", description: "", unitPrice: 3 });
      const rows = [
        row(2, "bolt", { description: "m3", unit: "pcs", unitPrice: 2.5 }),
        row(3, "Nut", { description: "", unitPrice: 1 }),
        row(4, "Bolt", { description: "M4", unitPrice: 4 }),
        row(5, "Screw", { unitPrice: null }),
      ];
      const lines = [
        { row: 2, outcome: "changed", oldPrice: 200 },
        { row: 3, outcome: "same" },
        { row: 4, outcome: "new" },
        { row: 5, outcome: "new" },
      ];
      const before = await prices();
      expect(await previewProductRows(rows)).toEqual({ success: true, lines });
      expect(await prices()).toEqual(before);

      expect(await importProductRows(rows)).toEqual({ success: true, lines });
      expect(await prices()).toEqual([
        ["bolt", "m3", "TWD", 250],
        ["Bolt", "M4", "TWD", 400],
        ["Nut", null, "TWD", 100],
        ["Screw", null, "TWD", null],
        ["Washer", null, "TWD", 300],
      ]);
      // Nothing is left to do the second time.
      expect(await previewProductRows(rows)).toMatchObject({
        lines: [{ outcome: "same" }, { outcome: "same" }, { outcome: "same" }, { outcome: "same" }],
      });
    });

    it("keeps what the table has no column for", async () => {
      await add({ isTaxable: false });
      await importProducts([row(2, "Bolt", { unitPrice: 9 })]);
      expect(await getAllProducts()).toMatchObject([{ description: "M3", unit: "pcs", unitPrice: 900, isTaxable: false }]);
      await importProducts([row(2, "Bolt", { description: "M3", unit: "", isTaxable: true })]);
      expect(await getAllProducts()).toMatchObject([{ description: "M3", unit: null, unitPrice: 900, isTaxable: true }]);
    });

    it("does not take another size of a product for that product", async () => {
      await add({ unitPrice: 2 });
      expect(await importProducts([row(2, "Bolt", { description: "M8", unitPrice: 5 })])).toEqual([
        { row: 2, outcome: "new" },
      ]);
      // With two of them, a line without a description could be either.
      expect(await importProducts([row(2, "Bolt", { unitPrice: 7 })])).toEqual([{ row: 2, outcome: "ambiguous" }]);
      expect(await prices()).toEqual([
        ["Bolt", "M3", "TWD", 200],
        ["Bolt", "M8", "TWD", 500],
      ]);
    });

    it("adds a description to the only product of that name without one", async () => {
      await add({ description: "", unitPrice: 2 });
      expect(await importProducts([row(2, "Bolt", { description: "M3", unitPrice: 2 })])).toEqual([
        { row: 2, outcome: "changed" },
      ]);
      expect(await prices()).toEqual([["Bolt", "M3", "TWD", 200]]);

      await add({ name: "Nut", description: "" });
      const sizes = [row(2, "Nut", { description: "M3" }), row(3, "Nut", { description: "M4" })];
      expect((await importProducts(sizes)).map(({ outcome }) => outcome)).toEqual(["new", "new"]);
    });

    it("prices a product once per currency", async () => {
      await add({ unitPrice: 100 });
      await importProducts([row(2, "Bolt", { description: "M3", unitPrice: 3.5, currency: "USD" })]);
      expect(await prices()).toEqual([
        ["Bolt", "M3", "TWD", 10000],
        ["Bolt", "M3", "USD", 350],
      ]);
    });

    it("takes a line that is there twice once", async () => {
      expect(
        await importProducts([
          row(2, "É tagère", { description: "A" }),
          row(3, "é TAGÈRE", { description: " a" }),
          row(4, "é TAGÈRE"),
        ])
      ).toEqual([
        { row: 2, outcome: "new" },
        { row: 3, outcome: "duplicate" },
        { row: 4, outcome: "new" },
      ]);
      expect(await getAllProducts()).toHaveLength(2);
    });

    it("takes two thousand lines at once, and twice at the same time", async () => {
      const rows = Array.from({ length: 2000 }, (_, i) =>
        row(i + 1, `品項 ${i}`, { description: `規格 ${i}`, unit: "個", unitPrice: i })
      );
      const [a, b] = await Promise.all([importProductRows(rows), importProductRows(rows)]);
      if (!a.success || !b.success) throw new Error("import failed");
      expect([a, b].map(({ lines }) => lines[0].outcome).sort()).toEqual(["new", "same"]);
      expect((await getPriceList()).metadata.total).toBe(2000);
      const raised = rows.map((line) => ({ ...line, unitPrice: line.unitPrice! + 1 }));
      const result = await importProductRows(raised);
      expect(result).toMatchObject({ success: true });
      expect((await db.select().from(products).limit(1))[0].unitPrice! % 100).toBe(0);
      expect((await previewProductRows([...raised, row(2001, "one too many")])).success).toBe(false);
    });
  });

  describe("suggestions", () => {
    const suggested = async (q: string, currency?: string) =>
      (await (q ? searchProductOptions(q, { currency }) : recentProductOptions({ currency }))).map((o) => [
        o.source,
        o.productName,
        o.description,
        o.unitPrice,
      ]);

    it("have the price list's price, not the one of the last quote", async () => {
      await quote([
        { productName: "bolt", description: "a special price", unitPrice: 1 },
        { productName: "Bolt cutter", unitPrice: 50 },
      ]);
      await add({ unitPrice: 2 });
      expect(await suggested("bol")).toEqual([
        ["list", "Bolt", "M3", 200],
        ["past", "Bolt cutter", null, 5000],
      ]);
      expect((await searchProductOptions("bolt"))[0]).toEqual({
        source: "list",
        productName: "Bolt",
        description: "M3",
        unit: "pcs",
        unitPrice: 200,
        isTaxable: true,
      });
    });

    it("find a product by its description, after those with it in the name", async () => {
      await add({ name: "Anchor", description: "with bolt" });
      await add({ name: "Zinc bolt" });
      await add({ name: "Bolt", description: "M4" });
      await add({ name: "Bolt", description: "M3" });
      expect((await suggested("bolt")).map(([, name, description]) => [name, description])).toEqual([
        ["Bolt", "M3"],
        ["Bolt", "M4"],
        ["Zinc bolt", "M3"],
        ["Anchor", "with bolt"],
      ]);
    });

    it("are priced in the quote's currency, or not at all", async () => {
      await add({ unitPrice: 100 });
      await add({ unitPrice: 3.5, currency: "USD" });
      await add({ name: "Nut", description: "", unitPrice: 50 });
      expect(await suggested("", "USD")).toEqual([
        ["list", "Bolt", "M3", 350],
        ["list", "Nut", null, null],
      ]);
      expect(await suggested("bolt")).toEqual([["list", "Bolt", "M3", 10000]]);
      expect(await suggested("bolt", "EUR")).toEqual([["list", "Bolt", "M3", null]]);
    });

    it("start with what was used last, before anything is typed", async () => {
      await add({ name: "Anchor" });
      await add({ name: "Bolt" });
      await add({ name: "Cable" });
      await quote([{ productName: "cable", unitPrice: 1 }]);
      await quote([
        { productName: "Bolt", unitPrice: 1 },
        { productName: "One-off", unitPrice: 9 },
      ]);
      expect((await suggested("")).map(([source, name]) => [source, name])).toEqual([
        ["list", "Bolt"],
        ["list", "Cable"],
        ["list", "Anchor"],
        ["past", "One-off"],
      ]);
    });
  });
});
