jest.mock("@/lib/auth/guard", () => jest.requireActual("../../helpers/guard").guardMock());
jest.mock("@/services/settings", () => ({ getSettings: jest.fn() }));
jest.mock("@/services/quotes", () => ({ quoteExportBatches: jest.fn() }));
jest.mock("@/services/price-list", () => ({ getAllProducts: jest.fn() }));

import type { NextRequest } from "next/server";
import { GET } from "@/app/api/export/products/route";
import { assertAuthenticated } from "@/lib/auth/guard";
import { readLayout, readProducts } from "@/lib/product-import";
import { decodeText, parseText } from "@/lib/spreadsheet";
import { priceListExample, priceListFilename, priceListToCsv } from "@/services/export";
import { getAllProducts, type Product } from "@/services/price-list";
import { getSettings } from "@/services/settings";
import { SHARED_VIEWER } from "../../helpers/guard";
import { testSettings } from "../actions/helpers";

const product = (overrides: Partial<Product> = {}): Product => ({
  id: 1,
  name: "螺絲",
  description: "M3",
  unit: "包",
  unitPrice: 3500,
  currency: "TWD",
  isTaxable: true,
  ...overrides,
});

const LIST = [
  product(),
  product({ id: 2, name: '-5 度冷凍櫃, 大', description: '高 72"\n附輪', unit: null, unitPrice: 1234567_50 }),
  product({ id: 3, name: "Training", description: null, unit: "hour", unitPrice: null, currency: "USD", isTaxable: false }),
  product({ id: 4, name: "Bolt", description: null, unit: "pcs", unitPrice: 5, currency: "USD" }),
  product({ id: 5, name: "Valve", description: null, unit: "pcs", unitPrice: 1200, currency: "KWD" }),
];

const readBack = (csv: string) => {
  const layout = readLayout(parseText(decodeText(new TextEncoder().encode(csv))), "EUR");
  return readProducts(layout, layout.columns, { currency: "EUR", taxRateBp: 500, withTax: false });
};

describe("priceListToCsv", () => {
  it("writes prices in the digits of their currency", () => {
    const lines = priceListToCsv(LIST, "en").split("\r\n");
    expect(lines[0]).toBe("\ufeffName,Description,Unit,Unit price,Currency,Taxable");
    expect(lines[1]).toBe("螺絲,M3,包,35,TWD,Yes");
    expect(lines).toContain("Training,,hour,On request,USD,No");
    expect(lines).toContain("Bolt,,pcs,0.05,USD,Yes");
    expect(lines).toContain("Valve,,pcs,12.000,KWD,Yes");
  });

  it("does not let a spreadsheet calculate a name", () => {
    expect(priceListToCsv([product({ name: "=1+1", description: "+886" })], "en")).toContain("'=1+1,'+886,");
  });

  it.each(["en", "zh-TW"] as const)("can be imported again (%s)", (locale) => {
    const { rows, problems } = readBack(priceListToCsv(LIST, locale));
    expect(problems).toEqual([]);
    expect(rows).toEqual(
      LIST.map(({ name, description, unit, unitPrice, currency, isTaxable }) => ({
        row: expect.any(Number),
        name,
        description: description ?? "",
        unit: unit ?? "",
        unitPrice: unitPrice === null ? null : unitPrice / 100,
        currency,
        isTaxable,
      }))
    );
  });

  it.each(["en", "zh-TW"] as const)("has an example that can be imported (%s)", (locale) => {
    const { rows, problems } = readBack(priceListExample(locale, "TWD"));
    expect(problems).toEqual([]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ unitPrice: 120, currency: "TWD", isTaxable: true });
  });
});

describe("GET /api/export/products", () => {
  const request = (query = "") =>
    ({
      nextUrl: new URL(`http://localhost/api/export/products${query}`),
      headers: new Headers(),
      cookies: { get: () => undefined },
    }) as unknown as NextRequest;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: new Date("2026-10-09T17:00:00Z") });
    jest.mocked(assertAuthenticated).mockResolvedValue(SHARED_VIEWER);
    jest.mocked(getSettings).mockResolvedValue(testSettings());
    jest.mocked(getAllProducts).mockResolvedValue(LIST);
  });
  afterEach(() => jest.useRealTimers());

  it("downloads the list, named after the day in the company's time zone", async () => {
    const response = await GET(request("?lang=zh-TW"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="price-list-20261010.csv"');
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toContain("名稱,說明,單位,單價,幣別,應稅");
    expect(priceListFilename("2026-10-10")).toBe("price-list-20261010.csv");
  });

  it("downloads an example without reading the list", async () => {
    const response = await GET(request("?lang=en&example=1"));
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="price-list-example.csv"');
    expect(await response.text()).toContain("Ball bearing");
    expect(getAllProducts).not.toHaveBeenCalled();
  });

  it("is for people who are signed in", async () => {
    jest.mocked(assertAuthenticated).mockRejectedValue(new Error("UNAUTHENTICATED"));
    const response = await GET(request());
    expect(response.status).toBe(401);
    expect(getAllProducts).not.toHaveBeenCalled();
  });

  it("answers 500 without details when the list cannot be read", async () => {
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    jest.mocked(getAllProducts).mockRejectedValue(new Error("no database"));
    const response = await GET(request());
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("no database");
    log.mockRestore();
  });
});
