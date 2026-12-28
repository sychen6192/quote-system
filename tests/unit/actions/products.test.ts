jest.mock("@/lib/auth/guard", () => jest.requireActual("../../helpers/guard").guardMock());
jest.mock("@/db", () => ({ db: { insert: jest.fn(), update: jest.fn() } }));
jest.mock("@/services/price-list", () => ({
  productValues: jest.requireActual("@/services/price-list").productValues,
  deleteAllProducts: jest.fn(),
  deleteProduct: jest.fn(),
  importProducts: jest.fn(),
  previewImport: jest.fn(),
}));

import {
  clearPriceList,
  importProductRows,
  previewProductRows,
  removeProduct,
  saveProduct,
} from "@/actions/products";
import { db } from "@/db";
import { assertAdmin } from "@/lib/auth/guard";
import { deleteAllProducts, deleteProduct, importProducts, previewImport } from "@/services/price-list";

const mockAdmin = assertAdmin as jest.Mock;
const mockDb = db as unknown as { insert: jest.Mock; update: jest.Mock };
const PRODUCT = { name: "Bolt", unitPrice: "2.5", currency: "TWD" };
const ROWS = [{ row: 2, name: "Bolt", unitPrice: 2.5, currency: "TWD" }];

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe.each<[string, () => Promise<unknown>]>([
  ["saveProduct", () => saveProduct(PRODUCT)],
  ["saveProduct (change)", () => saveProduct(PRODUCT, 1)],
  ["removeProduct", () => removeProduct(1)],
  ["clearPriceList", () => clearPriceList()],
  ["previewProductRows", () => previewProductRows(ROWS)],
  ["importProductRows", () => importProductRows(ROWS)],
])("%s", (_, run) => {
  it.each([
    ["UNAUTHENTICATED", "UNAUTHORIZED"],
    ["FORBIDDEN", "FORBIDDEN"],
  ])("does nothing for someone who is %s", async (error, code) => {
    mockAdmin.mockRejectedValueOnce(new Error(error));
    expect(await run()).toMatchObject({ success: false, code });
    for (const touched of [mockDb.insert, mockDb.update, deleteProduct, deleteAllProducts, previewImport, importProducts]) {
      expect(touched).not.toHaveBeenCalled();
    }
  });
});

describe("input", () => {
  it.each<[string, unknown, Record<string, string[]>]>([
    ["nothing", undefined, { _form: ["invalidValue"] }],
    ["no name", { ...PRODUCT, name: " " }, { name: ["required"] }],
    ["a price that is none", { ...PRODUCT, unitPrice: "abc" }, { unitPrice: ["invalidNumber"] }],
    ["a negative price", { ...PRODUCT, unitPrice: -1 }, { unitPrice: ["priceNonNegative"] }],
    ["a price in mills", { ...PRODUCT, unitPrice: "0.125" }, { unitPrice: ["tooManyDecimals"] }],
    ["an unknown currency", { ...PRODUCT, currency: "XYZ" }, { currency: ["invalidCurrency"] }],
    ["text that is too long", { ...PRODUCT, unit: "x".repeat(21), description: "x".repeat(2001) }, { unit: ["tooLong"], description: ["tooLong"] }],
  ])("is refused with %s", async (_, input, fieldErrors) => {
    expect(await saveProduct(input)).toEqual({ success: false, code: "VALIDATION", fieldErrors });
  });

  it.each([0, -1, 1.5, "1; drop table products", null, 2 ** 31])("is not a product id: %p", async (id) => {
    expect(await saveProduct(PRODUCT, id as number)).toMatchObject({ code: "NOT_FOUND" });
    expect(await removeProduct(id as number)).toMatchObject({ code: "NOT_FOUND" });
    expect(deleteProduct).not.toHaveBeenCalled();
  });

  it("must be a list of products to import", async () => {
    for (const rows of [undefined, [], {}, [{ row: 1 }], [{ ...ROWS[0], unitPrice: -1 }], Array(2001).fill(ROWS[0])]) {
      expect(await importProductRows(rows)).toMatchObject({ success: false, code: "VALIDATION" });
    }
    expect(importProducts).not.toHaveBeenCalled();
  });
});

it("logs what went wrong and answers without it", async () => {
  (previewImport as jest.Mock).mockRejectedValueOnce(new Error("relation products does not exist"));
  (deleteProduct as jest.Mock).mockRejectedValueOnce(new Error("relation products does not exist"));
  mockDb.insert.mockImplementationOnce(() => {
    throw new Error("relation products does not exist");
  });
  for (const result of [await previewProductRows(ROWS), await removeProduct(1), await saveProduct(PRODUCT)]) {
    expect(result).toMatchObject({ success: false, code: "INTERNAL" });
    expect(JSON.stringify(result)).not.toContain("relation");
  }
  expect(console.error).toHaveBeenCalledTimes(3);
});
