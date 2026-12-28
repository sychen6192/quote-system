import {
  parseCurrency,
  parseTaxable,
  readLayout,
  readPrice,
  readProducts,
  tableWidth,
  type ColumnMap,
} from "@/lib/product-import";
import { parseText } from "@/lib/spreadsheet";

const table = (text: string) => parseText(text.replace(/ \| /g, "\t"));
const read = (text: string, currency = "TWD") => {
  const layout = readLayout(table(text));
  return readProducts(layout.products, layout.columns, currency);
};
const NONE: ColumnMap = { name: null, description: null, unit: null, unitPrice: null, currency: null, isTaxable: null };

describe("readLayout", () => {
  it.each<[string, string, Partial<ColumnMap>]>([
    ["the usual titles", "品名 | 規格 | 單位 | 單價\n螺絲 | M3 | 包 | 35", { name: 0, description: 1, unit: 2, unitPrice: 3 }],
    ["English ones", "Item | Description | Unit | Unit price | Currency | Taxable\nBolt | M3 | pcs | 2 | USD | yes", { name: 0, description: 1, unit: 2, unitPrice: 3, currency: 4, isTaxable: 5 }],
    ["columns that are not needed", "項次 | 料號 | 產品編號 | 品名 | 成本 | 售價 | 小計\n1 | A1 | B1 | 螺絲 | 10 | 35 | 35", { name: 3, unitPrice: 5 }],
    ["notes in brackets and marks", "品名* | 單價（未稅/NT$） | 單位：\n螺絲 | 35 | 包", { name: 0, unitPrice: 1, unit: 2 }],
    ["longer titles", "產品中文名稱 | 2026 建議售價\n螺絲 | 35", { name: 0, unitPrice: 1 }],
    ["the price without tax beside the one with it", "品名 | 含稅單價 | 未稅單價\n螺絲 | 36.75 | 35", { name: 0, unitPrice: 2 }],
    ["our own export", "名稱 | 說明 | 單位 | 單價 | 幣別 | 應稅\n螺絲 | M3 | 包 | 35 | TWD | 是", { name: 0, description: 1, unit: 2, unitPrice: 3, currency: 4, isTaxable: 5 }],
  ])("finds %s", (_, text, columns) => {
    const layout = readLayout(table(text));
    expect(layout.columns).toEqual({ ...NONE, ...columns });
    expect(layout.titles?.row).toBe(1);
    expect(layout.products).toHaveLength(1);
  });

  it("does not take a price that includes tax for the unit price", () => {
    for (const title of ["含稅價格", "單價(含稅)", "Price (tax incl.)"]) {
      expect(readLayout(table(`品名 | ${title}\n螺絲 | 35`)).columns).toEqual({ ...NONE, name: 0 });
    }
  });

  it("skips headings above the titles", () => {
    const layout = readLayout(table("宏達五金\n2026 價目表\n\n品名 | 單價\n螺絲 | 35"));
    expect(layout.titles?.row).toBe(4);
    expect(layout.products).toEqual([{ row: 5, cells: ["螺絲", "35"] }]);
  });

  it("goes by the cells when there are no titles", () => {
    const layout = readLayout(table("1 | 螺絲 | M3×10 不鏽鋼 | 包 | 35\n2 | 螺帽 | M3 不鏽鋼 | 個 | NT$1,200"));
    expect(layout).toMatchObject({
      titles: null,
      columns: { ...NONE, name: 1, description: 2, unit: 3, unitPrice: 4 },
    });
    expect(layout.products).toHaveLength(2);
    expect(readLayout(table("螺絲 | US$10\n螺帽 | US$5.5")).columns).toEqual({ ...NONE, name: 0, unitPrice: 1 });
    expect(readLayout(table("螺絲\n螺帽")).columns).toEqual({ ...NONE, name: 0 });
    expect(readLayout(table("教育訓練 | 面議\n螺絲 | 35")).columns).toEqual({ ...NONE, name: 0, unitPrice: 1 });
    expect(readLayout([]).columns).toEqual(NONE);
  });

  it("finds the names by their cells when their title says nothing", () => {
    expect(readLayout(table("機種 | 單位 | 單價\nX100 | 台 | 35000")).columns).toEqual({
      ...NONE,
      name: 0,
      unit: 1,
      unitPrice: 2,
    });
  });

  it("knows how many columns there are to choose from", () => {
    expect(tableWidth(readLayout(table("品名 | 單價\n螺絲 | 35 | 舊價 30")))).toBe(3);
    expect(tableWidth({ titles: null, products: [] })).toBe(0);
  });
});

describe("readPrice", () => {
  it.each([
    ["35", 35],
    ["35.5", 35.5],
    ["1,200", 1200],
    ["NT$1,200", 1200],
    ["NT$ 1,234,567.50 ", 1234567.5],
    ["$1,200", 1200],
    ["1200元", 1200],
    ["TWD 1200", 1200],
    ["１，２００", 1200],
    ["0", 0],
    ["1.234,50", 1234.5],
    ["1.234.567", 1234567],
    ["12,34,567", 1234567],
    ["1,5", 1.5],
  ])("reads %s", (cell, price) => {
    expect(readPrice(cell, "TWD")).toBe(price);
  });

  it.each([
    ["", "missingPrice"],
    [" - ", "missingPrice"],
    ["$ -", "missingPrice"],
    ["100~200", "unreadablePrice"],
    ["US$10", "unreadablePrice"],
    ["#N/A", "unreadablePrice"],
    ["1,23,4", "unreadablePrice"],
    ["-5", "negativePrice"],
    ["(100)", "negativePrice"],
    ["0.125", "priceDecimals"],
    // Twelve hundred to a German, one and a fifth to everybody else.
    ["1.200", "priceDecimals"],
    ["9999999999999", "priceTooLarge"],
  ])("does not guess what %p is", (cell, problem) => {
    expect(readPrice(cell, "TWD")).toBe(problem);
  });

  it.each(["面議", " 電洽 ", "請 洽詢", "On request", "TBD"])("takes %p for no fixed price", (cell) => {
    expect(readPrice(cell, "TWD")).toBeNull();
  });

  it("knows the signs of the list's own currency", () => {
    expect(readPrice("US$10", "USD")).toBe(10);
    expect(readPrice("$10.50", "USD")).toBe(10.5);
    expect(readPrice("€ 1.234,50", "EUR")).toBe(1234.5);
    expect(readPrice("￥1200", "JPY")).toBe(1200);
    expect(readPrice("€10", "USD")).toBe("unreadablePrice");
  });
});

describe("other cells", () => {
  it("reads whether something is taxed", () => {
    for (const cell of ["應稅", "是", "V", "TRUE", "1", "", " Yes "]) expect(parseTaxable(cell)).toBe(true);
    for (const cell of ["免稅", "否", "X", "FALSE", "0", "Ｎ"]) expect(parseTaxable(cell)).toBe(false);
    expect(parseTaxable("含稅")).toBeUndefined();
  });

  it("reads currencies by code and by name", () => {
    expect(parseCurrency("usd")).toBe("USD");
    expect(parseCurrency("新台幣")).toBe("TWD");
    expect(parseCurrency("美金")).toBe("USD");
    expect(parseCurrency("NT$")).toBe("TWD");
    expect(parseCurrency(" ")).toBeNull();
    expect(parseCurrency("ABC")).toBeUndefined();
    expect(parseCurrency("constructor")).toBeUndefined();
  });
});

describe("readProducts", () => {
  it("reads the lines, with the row the spreadsheet shows", () => {
    expect(read("品名 | 規格 | 單位 | 單價 | 應稅\n 滾珠  軸承 | 6204 | 個 | NT$120 | 是\n\n安裝工資 |  | 式 | 3,000 | 免稅")).toEqual({
      rows: [
        { row: 2, name: "滾珠 軸承", description: "6204", unit: "個", unitPrice: 120, currency: "TWD", isTaxable: true },
        { row: 4, name: "安裝工資", description: "", unit: "式", unitPrice: 3000, currency: "TWD", isTaxable: false },
      ],
      problems: [],
    });
  });

  it("leaves out what the table has no column for, so that an import does not empty it", () => {
    expect(read("品名 | 單價\n螺絲 | 35").rows).toEqual([{ row: 2, name: "螺絲", unitPrice: 35, currency: "TWD" }]);
    expect(read("品名 | 規格\n螺絲 | M3").rows).toEqual([{ row: 2, name: "螺絲", description: "M3", currency: "TWD" }]);
  });

  it("prices each line in its own currency, or else in the one of the list", () => {
    const { rows, problems } = read("品名 | 單價 | 幣別\n甲 | US$10 | USD\n乙 | €20 | \n丙 | 30 | XYZ", "EUR");
    expect(rows.map(({ name, unitPrice, currency }) => [name, unitPrice, currency])).toEqual([
      ["甲", 10, "USD"],
      ["乙", 20, "EUR"],
    ]);
    expect(problems).toEqual([{ row: 4, name: "丙", problem: "unknownCurrency", value: "XYZ" }]);
  });

  it("says why a line is left out", () => {
    const long = "長".repeat(201);
    expect(
      read(
        [
          "品名 | 規格 | 單位 | 單價 | 應稅",
          "【五金類】",
          " | M3 | 包 | 35",
          "甲 |  | 個 | 約 100",
          `${long} |  | 個 | 5`,
          `乙 |  | ${"個".repeat(21)} | 5`,
          `丙 | ${"字".repeat(2001)} | 個 | 5`,
          "丁 |  | 個 | 5 | 不一定",
          "戊 | M3 | 個 | 5",
          "戊 | m3 | 個 | 6",
          "戊 | M4 | 個 | 6",
        ].join("\n")
      )
    ).toMatchObject({
      rows: [
        { row: 9, name: "戊", description: "M3" },
        { row: 11, name: "戊", description: "M4" },
      ],
      problems: [
        { row: 2, name: "【五金類】", problem: "missingPrice" },
        { row: 3, name: "", problem: "missingName" },
        { row: 4, name: "甲", problem: "unreadablePrice", value: "約 100" },
        { row: 5, problem: "nameTooLong" },
        { row: 6, name: "乙", problem: "unitTooLong" },
        { row: 7, name: "丙", problem: "descriptionTooLong" },
        { row: 8, name: "丁", problem: "unreadableTaxable", value: "不一定" },
        { row: 10, name: "戊", problem: "duplicate", value: "9" },
      ],
    });
  });

  it("takes products without a fixed price", () => {
    expect(read("品名 | 單價\n教育訓練 | 面議\n螺絲 | 35")).toEqual({
      rows: [
        { row: 2, name: "教育訓練", unitPrice: null, currency: "TWD" },
        { row: 3, name: "螺絲", unitPrice: 35, currency: "TWD" },
      ],
      problems: [],
    });
  });

  it("takes back the apostrophe that an export puts before a formula", () => {
    expect(read("品名 | 單價\n'-5 度冷凍櫃 | 100\n'90 年份茶 | 100").rows.map(({ name }) => name)).toEqual([
      "-5 度冷凍櫃",
      "'90 年份茶",
    ]);
  });

  it("ignores lines with nothing in the chosen columns", () => {
    expect(read("品名 | 單價 | 備忘\n螺絲 | 35\n |  | 以下空白")).toMatchObject({
      rows: [{ name: "螺絲" }],
      problems: [],
    });
  });
});
