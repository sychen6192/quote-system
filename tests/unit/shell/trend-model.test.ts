import { buildTrend, niceCeil } from "@/components/dashboard/trend-model";

describe("niceCeil", () => {
  it.each([
    [0, 0],
    [-5, 0],
    [1, 1],
    [7, 10],
    [12, 20],
    [21, 25],
    [26, 50],
    [750750, 1000000],
    [449400, 500000],
    [1000, 1000],
    [1000.01, 2000],
    [0.3, 0.5],
  ])("%s → %s", (value, expected) => {
    expect(niceCeil(value)).toBeCloseTo(expected, 9);
  });
});

describe("buildTrend", () => {
  it("names its currency only when there are quotes in others too", () => {
    expect(buildTrend(months, { locale: "en", money }).currency).toBeNull();
    expect(buildTrend(months, { locale: "en", money, otherCurrencies: true }).currency).toBe("TWD");
  });

  const money = { currency: "TWD", currencyLocale: "zh-TW" };
  const months = [
    { month: "2025-12", value: 0, count: 0 },
    { month: "2026-10", value: 56280000, count: 2 },
    { month: "2026-11", value: 75075000, count: 2 },
  ];

  it("scales bars to a round top gridline and marks the last month as current", () => {
    const model = buildTrend(months, { locale: "zh-TW", money });
    expect(model.bars.map((bar) => bar.ratio)).toEqual([0, 0.5628, 0.75075]);
    expect(model.bars.map((bar) => bar.current)).toEqual([false, false, true]);
    expect(model.ticks.map((tick) => tick.ratio)).toEqual([0, 0.5, 1]);
    expect(model.ticks.map((tick) => tick.label)).toEqual(["0", "50萬", "100萬"]);
    expect(model.total).toBe("$1,313,550");
  });

  it("names months in the UI language and keeps money in the business format", () => {
    const zh = buildTrend(months, { locale: "zh-TW", money });
    expect(zh.bars[0]).toMatchObject({ label: "12月", name: "2025年12月", amount: "$0", count: 0 });
    const en = buildTrend(months, { locale: "en", money });
    expect(en.bars[2]).toMatchObject({ label: "Nov", name: "November 2026", amount: "$750,750" });
    expect(en.ticks.map((tick) => tick.label)).toEqual(["0", "500K", "1M"]);
  });

  it("has no gridlines when nothing was accepted", () => {
    const model = buildTrend(
      months.map((m) => ({ ...m, value: 0, count: 0 })),
      { locale: "en", money }
    );
    expect(model.ticks).toEqual([]);
    expect(model.bars.every((bar) => bar.ratio === 0)).toBe(true);
    expect(model.total).toBe("$0");
  });
});
