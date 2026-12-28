jest.mock("@/db", () => ({ db: { select: jest.fn(), execute: jest.fn() } }));
jest.mock("@/services/settings", () => ({ getSettings: jest.fn() }));

import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { getAcceptedByMonth, getDashboardMetrics } from "@/services/dashboard";
import { getSettings } from "@/services/settings";

const dialect = new PgDialect();
const mockSelect = db.select as jest.Mock;
const mockExecute = db.execute as jest.Mock;

let fields: Record<string, SQL> = {};
let rows: Record<string, unknown>[] = [];

beforeEach(() => {
  (getSettings as jest.Mock).mockResolvedValue({
    region: { timezone: "Asia/Taipei" },
    money: { currency: "TWD" },
  });
  rows = [{ currency: "TWD", openCount: "2", decided90: "4", accepted90: "1" }];
  mockSelect.mockImplementation((selection: Record<string, SQL>) => {
    fields = selection;
    return { from: () => ({ groupBy: async () => rows }) };
  });
});

const paramsOf = (name: string) => dialect.sqlToQuery(fields[name]).params;

describe("getDashboardMetrics", () => {
  it("maps counts to numbers and the 90-day rate to 0–1", async () => {
    const m = await getDashboardMetrics({ today: "2026-10-09", timeZone: "UTC" });
    expect(m.openCount).toBe(2);
    expect(m.acceptanceRate90d).toBe(0.25);
    expect(m.totalQuotes).toBe(0);
  });

  it("adds up counts over the currencies, but keeps their amounts apart", async () => {
    rows = [
      { currency: "USD", openCount: "1", openPipeline: "9900", decided90: "2", accepted90: "2", totalCustomers: "3" },
      { currency: "TWD", openCount: "2", openPipeline: "50000", decided90: "2", accepted90: "1", totalCustomers: "3" },
      { currency: "EUR", openCount: "0", openPipeline: "0", totalCustomers: "3" },
    ];
    const m = await getDashboardMetrics({ today: "2026-10-09", timeZone: "UTC" });
    expect(m).toMatchObject({ openCount: 3, acceptanceRate90d: 0.75, totalCustomers: 3, otherCurrencies: true });
    expect(m.openPipeline).toEqual([
      { currency: "TWD", amount: 50000 },
      { currency: "USD", amount: 9900 },
    ]);
    expect(m.acceptedThisMonth).toEqual([]);
  });

  it("is all zeros without a quote", async () => {
    rows = [];
    const m = await getDashboardMetrics({ today: "2026-10-09", timeZone: "UTC" });
    expect(m).toMatchObject({ totalQuotes: 0, totalCustomers: 0, openPipeline: [], acceptanceRate90d: null, otherCurrencies: false });
  });

  it("derives the month from today and the 90-day window", async () => {
    await getDashboardMetrics({ today: "2026-10-09", timeZone: "Asia/Taipei" });
    expect(paramsOf("acceptedThisMonthCount")).toEqual(
      expect.arrayContaining(["Asia/Taipei", "2026-10-01", "2026-10-09"])
    );
    expect(paramsOf("decided90")).toEqual(expect.arrayContaining(["2026-07-11"]));
  });

  it("ignores an invalid monthStart / timeZone instead of sending it to SQL", async () => {
    await getDashboardMetrics({ today: "2026-10-09", monthStart: "bogus", timeZone: "Mars/Base" });
    const params = paramsOf("acceptedThisMonthCount");
    expect(params).toEqual(expect.arrayContaining(["UTC", "2026-10-01"]));
    expect(params).not.toContain("bogus");
  });
});

describe("getAcceptedByMonth", () => {
  beforeEach(() => {
    mockExecute.mockReset();
    mockExecute.mockResolvedValue([
      { month: "2026-10", value: "56280000", count: "2" },
      { month: "2026-08", value: "28980000", count: "1" },
    ]);
  });

  it("returns every month of the range, oldest first, with zeros where nothing was accepted", async () => {
    const months = await getAcceptedByMonth({ today: "2026-10-09", timeZone: "Asia/Taipei", months: 4 });
    expect(months).toEqual([
      { month: "2026-07", value: 0, count: 0 },
      { month: "2026-08", value: 28980000, count: 1 },
      { month: "2026-09", value: 0, count: 0 },
      { month: "2026-10", value: 56280000, count: 2 },
    ]);
  });

  it("asks for the range from the first day of its first month to today, in the business timezone", async () => {
    await getAcceptedByMonth({ today: "2026-01-15", timeZone: "Asia/Taipei" });
    const { sql, params } = dialect.sqlToQuery(mockExecute.mock.calls[0][0]);
    expect(params).toEqual(expect.arrayContaining(["Asia/Taipei", "2025-02-01", "2026-01-15"]));
    expect(sql).toContain("= 'accepted'");
  });

  it("clamps the number of months and ignores an invalid timezone", async () => {
    expect(await getAcceptedByMonth({ today: "2026-10-09", timeZone: "Mars/Base", months: 500 })).toHaveLength(36);
    expect(dialect.sqlToQuery(mockExecute.mock.calls[0][0]).params).toContain("UTC");
    expect(await getAcceptedByMonth({ today: "2026-10-09", timeZone: "UTC", months: 0 })).toHaveLength(12);
  });
});
