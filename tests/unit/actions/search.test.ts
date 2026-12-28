jest.mock("@/lib/auth/guard", () => jest.requireActual("../../helpers/guard").guardMock());
jest.mock("@/services/customers", () => ({
  searchCustomerOptions: jest.fn(),
  recentCustomerOptions: jest.fn(),
}));
jest.mock("@/services/products", () => ({
  searchProductOptions: jest.fn(),
  recentProductOptions: jest.fn(),
}));

import { searchCustomers, searchProducts } from "@/actions/search";
import { assertAuthenticated } from "@/lib/auth/guard";
import { SHARED_VIEWER } from "../../helpers/guard";
import { recentCustomerOptions, searchCustomerOptions } from "@/services/customers";
import { recentProductOptions, searchProductOptions } from "@/services/products";

const mockAuth = assertAuthenticated as jest.Mock;
const mockCustomers = searchCustomerOptions as jest.Mock;
const mockRecent = recentCustomerOptions as jest.Mock;
const mockProducts = searchProductOptions as jest.Mock;
const mockRecentProducts = recentProductOptions as jest.Mock;

beforeEach(() => {
  mockAuth.mockResolvedValue(SHARED_VIEWER);
  mockCustomers.mockResolvedValue([{ companyName: "Acme" }]);
  mockRecent.mockResolvedValue([{ companyName: "Recent Co" }]);
  mockProducts.mockResolvedValue([{ productName: "Widget", unitPrice: 100 }]);
  mockRecentProducts.mockResolvedValue([{ productName: "Recent item", unitPrice: 200 }]);
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe.each([
  ["searchCustomers", searchCustomers, mockCustomers, mockRecent, 8],
  ["searchProducts", searchProducts, mockProducts, mockRecentProducts, { currency: undefined, limit: 8 }],
] as const)("%s", (_name, action, service, recent, query) => {
  it.each(["ac", ""])("returns UNAUTHORIZED first (%p)", async (q) => {
    mockAuth.mockRejectedValueOnce(new Error("UNAUTHENTICATED"));
    await expect(action(q)).resolves.toMatchObject({ success: false, code: "UNAUTHORIZED" });
    expect(service).not.toHaveBeenCalled();
    expect(recent).not.toHaveBeenCalled();
  });

  it("trims, caps the query length and limits to 8 results", async () => {
    const res = await action(`  ${"a".repeat(150)}  `);
    expect(res.success).toBe(true);
    expect(service).toHaveBeenCalledWith("a".repeat(100), query);
  });

  it("drops NUL and control characters (Postgres rejects NUL)", async () => {
    await action("ac\u0000me");
    expect(service).toHaveBeenCalledWith("acme", query);
  });

  it("searches with a single character", async () => {
    await action(" 台 ");
    expect(service).toHaveBeenCalledWith("台", query);
  });

  it("returns INTERNAL (logged) when the query fails", async () => {
    service.mockRejectedValueOnce(new Error("relation does not exist"));
    const res = await action("ac");
    expect(res).toMatchObject({ success: false, code: "INTERNAL" });
    expect(JSON.stringify(res)).not.toContain("relation");
  });
});

describe.each([
  ["searchCustomers", searchCustomers, mockCustomers, mockRecent, 8, { companyName: "Recent Co" }],
  [
    "searchProducts",
    searchProducts,
    mockProducts,
    mockRecentProducts,
    { currency: undefined, limit: 8 },
    { productName: "Recent item", unitPrice: 200 },
  ],
] as const)("%s with nothing typed", (_name, action, service, recent, query, first) => {
  it.each(["", "   ", "\u0000", null, 42])("lists the most recent entries for %p", async (q) => {
    await expect(action(q)).resolves.toEqual({ success: true, data: [first] });
    expect(recent).toHaveBeenCalledWith(query);
    expect(service).not.toHaveBeenCalled();
  });

  it("returns INTERNAL (logged) when the list fails", async () => {
    recent.mockRejectedValueOnce(new Error("relation does not exist"));
    const res = await action("");
    expect(res).toMatchObject({ success: false, code: "INTERNAL" });
    expect(JSON.stringify(res)).not.toContain("relation");
  });
});

describe("searchProducts: the quote's currency", () => {
  it("is passed on", async () => {
    await searchProducts("wid", "USD");
    expect(mockProducts).toHaveBeenCalledWith("wid", { currency: "USD", limit: 8 });
    await searchProducts("", "USD");
    expect(mockRecentProducts).toHaveBeenCalledWith({ currency: "USD", limit: 8 });
  });

  it.each(["", "usd", "ABC", "USD'; --", 42, null, { currency: "USD" }])("is ignored when it is not one (%p)", async (currency) => {
    await searchProducts("wid", currency);
    expect(mockProducts).toHaveBeenCalledWith("wid", { currency: undefined, limit: 8 });
  });
});
