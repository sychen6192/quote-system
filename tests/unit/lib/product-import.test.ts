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
const layoutOf = (text: string, currency = "TWD") => readLayout(table(text), currency);
/** As the dialog starts: what the table says about currency and tax counts. */
const read = (text: string, currency = "TWD", taxRateBp = 500) => {
  const layout = layoutOf(text, currency);
  const price = layout.columns.unitPrice ?? -1;
  return readProducts(layout, layout.columns, {
    currency: layout.currencies[price] ?? currency,
    taxRateBp,
    withTax: layout.withTax[price] ?? false,
  });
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
    const layout = layoutOf(text);
    expect(layout.columns).toEqual({ ...NONE, ...columns });
    expect(layout.titles?.row).toBe(1);
    expect(layout.products).toHaveLength(1);
  });

  it.each([
    ["單價(USD) | 單價(TWD)", 2],
    ["單價(TWD) | 單價(USD)", 1],
    ["單價 | 美金單價", 1],
    ["單價(含5%稅) | 單價(未稅)", 2],
    ["含稅 | 未稅", 2],
    ["舊單價 | 新單價", 2],
    ["原價 | 優惠價格", 2],
    ["成本 | 經銷價", 2],
    ["進貨單價 | 單價", 2],
    ["經銷價 | 價格生效日", 1],
    ["單價單位 | 單價", 2],
    ["Old price | Price (excl. VAT)", 2],
    ["Cost price | Selling price", 2],
    ["价格 | 含税价", 1],
  ])("finds the price among %s", (titles, column) => {
    expect(layoutOf(`品名 | ${titles}\n螺絲 | 100 | 105`).columns).toEqual({ ...NONE, name: 0, unitPrice: column });
  });

  it.each(["舊單價", "原價", "底價", "總價", "價格日期", "Total price", "Last price"])("leaves %s to the user", (title) => {
    expect(layoutOf(`品名 | ${title}\n螺絲 | 35`).columns).toEqual({ ...NONE, name: 0 });
  });

  it("knows titles in simplified characters", () => {
    expect(layoutOf("产品名称 | 规格 | 单位 | 单价 | 币别\n螺丝 | M3 | 包 | 35 | 人民币").columns).toEqual({
      ...NONE, name: 0, description: 1, unit: 2, unitPrice: 3, currency: 4,
    });
  });

  it("reads titles that go on in a second row", () => {
    const layout = layoutOf("品名 | 規格 | 單價 |  | 單位\n |  | 含稅 | 未稅 | \n膠帶 | 48mm | 105 | 100 | 捲");
    expect(layout.titles?.cells).toEqual(["品名", "規格", "單價 含稅", "單價 未稅", "單位"]);
    expect(layout.columns).toEqual({ ...NONE, name: 0, description: 1, unitPrice: 3, unit: 4 });
    expect(layout.products).toHaveLength(1);
    expect(layoutOf("品名 | 單價\n | (USD)\n軸承 | 12.5").currencies[1]).toBe("USD");
    // A product whose name is also a title is no second row of them.
    expect(layoutOf("品名 | 單價\n服務 | 100").products).toHaveLength(1);
  });

  it("takes the best row for the titles when a heading looks like some", () => {
    const layout = layoutOf("客戶名稱：大發 | 產品價格表\n品名 | 單價\n螺絲 | 35");
    expect(layout.titles?.row).toBe(2);
    // The titles of a second part of the list are not the first ones.
    expect(layoutOf("品名 | 單價\n螺絲 | 35\n品名 | 規格 | 單價\n螺帽 | M3 | 3").titles?.row).toBe(1);
  });

  it("does not take the numbers of the lines for names", () => {
    expect(layoutOf("項目 | 品名規格 | 單位 | 數量 | 單價\n1 | 配管工程 | 式 | 1 | 12000\n2 | 燈具安裝 | 組 | 10 | 350").columns).toEqual({
      ...NONE, name: 1, unit: 2, unitPrice: 4,
    });
    expect(layoutOf("Item | Description | Price\n1 | Bolt M3 | 35\n2 | Nut | 3").columns).toEqual({ ...NONE, name: 1, unitPrice: 2 });
    // Unless there is nothing else, or they are what the products are called.
    expect(layoutOf("Item | Price\n6204 | 120\n6205 | 130").columns).toEqual({ ...NONE, name: 0, unitPrice: 1 });
    expect(layoutOf("品名 | 廠牌 | 單價\n6204 | SKF | 120").columns).toEqual({ ...NONE, name: 0, description: 1, unitPrice: 2 });
  });

  it("puts tables that are side by side below each other", () => {
    const { rows, problems } = read("品名 | 單價 |  | 品名 | 單價\n紅茶 | 30 |  | 綠茶 | 30\n奶茶 | 45");
    expect(rows.map(({ row, name, unitPrice }) => [row, name, unitPrice])).toEqual([[2, "紅茶", 30], [3, "奶茶", 45], [2, "綠茶", 30]]);
    expect(problems).toEqual([]);
    // Two names of one product are not two tables.
    expect(layoutOf("品名 | 單價 | 品名(英文)\n螺絲 | 35 | Bolt").products[0].cells).toHaveLength(3);
  });

  it("skips headings above the titles", () => {
    const layout = layoutOf("宏達五金\n2026 價目表\n\n品名 | 單價\n螺絲 | 35");
    expect(layout.titles?.row).toBe(4);
    expect(layout.products).toEqual([{ row: 5, cells: ["螺絲", "35"] }]);
  });

  it("goes by the cells when there are no titles", () => {
    const layout = layoutOf("1 | 螺絲 | M3×10 不鏽鋼 | 包 | 35\n2 | 螺帽 | M3 不鏽鋼 | 個 | NT$1,200");
    expect(layout).toMatchObject({
      titles: null,
      columns: { ...NONE, name: 1, description: 2, unit: 3, unitPrice: 4 },
    });
    expect(layout.products).toHaveLength(2);
    expect(layoutOf("螺絲 | US$10\n螺帽 | US$5.5").columns).toEqual({ ...NONE, name: 0, unitPrice: 1 });
    expect(layoutOf("螺絲\n螺帽").columns).toEqual({ ...NONE, name: 0 });
    expect(layoutOf("教育訓練 | 面議\n螺絲 | 35").columns).toEqual({ ...NONE, name: 0, unitPrice: 1 });
    // What has a currency is the price, wherever it is; a model is not one.
    expect(layoutOf("螺絲 | NT$35 | 500\n螺帽 | NT$3 | 800").columns).toEqual({ ...NONE, name: 0, unitPrice: 1 });
    expect(layoutOf("LED100 | 35\nLED200 | 40").columns).toEqual({ ...NONE, name: 0, unitPrice: 1 });
    expect(readLayout([], "TWD").columns).toEqual(NONE);
  });

  it("finds the names by their cells when their title says nothing", () => {
    expect(layoutOf("機種 | 單位 | 單價\nX100 | 台 | 35000").columns).toEqual({
      ...NONE,
      name: 0,
      unit: 1,
      unitPrice: 2,
    });
  });

  it("knows how many columns there are to choose from", () => {
    expect(tableWidth(layoutOf("品名 | 單價\n螺絲 | 35 | 舊價 30"))).toBe(3);
    expect(tableWidth({ titles: null, products: [] })).toBe(0);
  });
});

describe("tax in the prices", () => {
  const said = (title: string) => layoutOf(`品名 | ${title}\n螺絲 | 105`).withTax[1];

  it.each([
    "含稅單價", "單價(含稅)", "單價(含5%稅)", "含營業稅單價", "單價(含 稅)", "單價（內含稅）", "稅後單價", "單價(稅含)", "單價 稅內含", "已稅單價",
    "含運含稅價", "含運費及稅單價", "不含運含稅價", "单价(含税)", "单价(含5%增值税)",
    "Price (inc. VAT)", "Price incl. 5% tax", "Price (tax incl.)", "Price (incl.)", "Tax-inclusive price", "Price with tax", "Price w/ VAT",
    "Gross price", "Price including shipping and VAT",
  ])("finds it by the title %p", (title) => {
    expect(said(title)).toBe(true);
  });

  it.each([
    "未稅單價", "單價(未稅)", "單價(不含稅)", "單價（未含稅）", "單價(不含5%稅)", "含運未稅價", "稅前單價", "單價(稅外加)", "單價（稅金另計）", "單價(未稅/NT$)",
    "单价(未税)", "Price (excl. VAT)", "Price ex. VAT", "Price before tax", "Price + 5% GST", "Price without tax", "Price (not incl. tax)", "Price (VAT not included)",
  ])("knows that %p comes without it", (title) => {
    expect(said(title)).toBe(false);
  });

  it.each(["單價", "單價(含運)", "單價（含關稅）", "Price", "Price (incl. shipping)", "Unit price"])("does not know with %p", (title) => {
    expect(said(title)).toBeNull();
  });

  it.each<[string, boolean | null]>([
    ["以下價格均含稅\n品名 | 單價\n螺絲 | 105", true],
    ["2026 年產品價目表（以下價格均含稅）\n\n品名 | 單價\n螺絲 | 105", true],
    ["品名 | 單價\n螺絲 | 105\n※以上報價含稅，不含運費", true],
    ["品名 | 規格 | 單價\n螺絲 | M3 | 105\n備註 | 以上價格含稅及運費", true],
    ["Prices include VAT\nItem | Price\nBolt | 105", true],
    ["以下價格未稅，含稅請加 5%\n品名 | 單價\n螺絲 | 105", false],
    ["Prices do not include VAT.\nItem | Price\nBolt | 105", false],
    ["如需含稅價請來電\n品名 | 單價\n螺絲 | 105", null],
    ["Acme Tools Inc.\nVAT ID 12345678\nItem | Price\nBolt | 105", null],
    ["Acme Inc. Tax ID 12345678\nItem | Price\nBolt | 105", null],
    ["含稅務諮詢服務\n品名 | 單價\n螺絲 | 105", null],
  ])("finds it in the notes of %p", (text, expected) => {
    const layout = layoutOf(text);
    expect(layout.withTax[layout.columns.unitPrice!]).toBe(expected);
  });

  it("goes by the title where a note says something else", () => {
    expect(layoutOf("以下價格均含稅\n品名 | 未稅單價 | 單價\n螺絲 | 100 | 105").withTax).toEqual([true, false, true]);
  });

  it("takes it out, which quotes add again", () => {
    expect(read("品名 | 單價(含稅)\n螺絲 | 105\n螺帽 | 100\n教育訓練 | 面議").rows.map(({ unitPrice }) => unitPrice)).toEqual([100, 95.24, null]);
    // A business that adds no tax to its quotes keeps the price.
    expect(read("品名 | 單價(含稅)\n螺絲 | 105", "TWD", 0).rows[0].unitPrice).toBe(105);
    // There is none in the price of what is not taxed.
    expect(read("品名 | 單價(含稅) | 應稅\n書 | 105 | 免稅\n筆 | 105 | 應稅").rows.map(({ unitPrice }) => unitPrice)).toEqual([105, 100]);
  });

  it("goes by what is said about a single line", () => {
    const { rows } = read("品名 | 單價 | 備註\n甲 | 105 | 含稅\n乙 | 100 | 未稅\n丙 | 100 | 含稅務申報\n丁 | 100");
    expect(rows.map(({ unitPrice, description }) => [unitPrice, description])).toEqual([
      [100, ""],
      [100, "未稅"],
      [100, "含稅務申報"],
      [100, ""],
    ]);
    expect(read("品名 | 單價 | 稅別\n甲 | 105 | 含稅\n乙 | 100 | 外加\n丙 | 100 | 免稅").rows.map(({ unitPrice, isTaxable }) => [unitPrice, isTaxable])).toEqual([
      [100, true],
      [100, true],
      [100, false],
    ]);
  });
});

describe("the currency of the prices", () => {
  const priced = (text: string, currency?: string) => {
    const layout = layoutOf(text, currency);
    return layout.currencies[layout.columns.unitPrice!];
  };

  it.each([
    ["單價(USD)", "USD"],
    ["美金單價", "USD"],
    ["Unit Price (USD)", "USD"],
    ["US$ price", "USD"],
    ["單價（未稅/NT$）", "TWD"],
    ["单价(人民币)", "CNY"],
    ["單價(元)", null],
    ["單價 台幣/美金", null],
    ["CAD 製圖單價", null],
  ])("is in the title %p", (title, currency) => {
    expect(priced(`品名 | ${title}\n軸承 | 12.5`)).toBe(currency);
  });

  it.each([
    ["幣別：美金\n品名 | 單價\n軸承 | 12.5", "USD"],
    ["Acme | All prices in USD\nItem | Price\nBearing | 12.5", "USD"],
    ["品名 | 單價\n軸承 | 12.5\n以上以歐元計價", "EUR"],
    ["匯率：1 USD = 31.5 價格每週更新\n品名 | 單價\n軸承 | 400", null],
    ["美金匯款帳號 0123\n品名 | 單價\n軸承 | 400", null],
    ["品名 | 單價\n軸承 | US$12.5\n皮帶 | US$8", "USD"],
    ["品名 | 單價\n軸承 | 12.5 美元\n皮帶 | 8 USD\n油封 | 3", "USD"],
    ["品名 | 單價\n軸承 | US$12.5\n皮帶 | 250\n油封 | 90", null],
    ["品名 | 單價\n軸承 | US$12.5\n皮帶 | NT$250", null],
  ])("is found in %p", (text, currency) => {
    expect(priced(text)).toBe(currency);
  });

  it("prices the lines in it", () => {
    expect(read("品名 | 單價(USD)\n軸承 | 12.5").rows).toEqual([{ row: 2, name: "軸承", unitPrice: 12.5, currency: "USD" }]);
    expect(read("品名 | 單價\n軸承 | US$12.5").rows[0]).toMatchObject({ unitPrice: 12.5, currency: "USD" });
    // One line in another currency is left out, not read in the wrong one.
    expect(read("品名 | 單價\n軸承 | US$12.5\n皮帶 | 250\n油封 | 90")).toMatchObject({
      rows: [{ name: "皮帶", currency: "TWD" }, { name: "油封", currency: "TWD" }],
      problems: [{ row: 2, problem: "unreadablePrice", value: "US$12.5" }],
    });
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
    ["NTD 1,200", 1200],
    ["NT$1,200元", 1200],
    ["新台幣 1,200 元", 1200],
    ["1\u00A0200\u00A0000", 1200000],
    ["1\u202F200,50", 1200.5],
    ["1'200", 1200],
    [" 1200\n", 1200],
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
    // Two prices, or half of one.
    ["350\n380", "unreadablePrice"],
    ["350 380", "unreadablePrice"],
    ["1200 990", "unreadablePrice"],
    ["1200\u00A0990", "unreadablePrice"],
    ["3元5", "unreadablePrice"],
    ["1,2000", "unreadablePrice"],
    ["0,450", "unreadablePrice"],
    ["1,200/個", "unreadablePrice"],
    ["-5", "negativePrice"],
    ["(100)", "negativePrice"],
    ["-NT$5", "negativePrice"],
    ["$-5", "negativePrice"],
    ["($100)", "negativePrice"],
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
    expect(readPrice("12.5 美元", "USD")).toBe(12.5);
  });

  it("reads three decimals where prices have them", () => {
    expect(readPrice("1.200", "KWD")).toBe(1.2);
    expect(readPrice("KWD 1.255", "KWD")).toBe("priceDecimals");
  });
});

describe("other cells", () => {
  it("reads whether something is taxed", () => {
    for (const cell of ["應稅", "是", "V", "TRUE", "1", "", " Yes "]) expect(parseTaxable(cell)).toBe(true);
    for (const cell of ["免稅", "否", "X", "FALSE", "0", "Ｎ"]) expect(parseTaxable(cell)).toBe(false);
    expect([parseTaxable("5%"), parseTaxable("5 %"), parseTaxable("0%")]).toEqual([true, true, false]);
    expect(parseTaxable("不一定")).toBeUndefined();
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

  it("does not take a part for the price where a comma split it", () => {
    const layout = readLayout(parseText("品名,單位,單價\n螺絲,個,1,200\n螺帽,個,35\n墊片,個,35,,300\n"), "TWD");
    expect(readProducts(layout, layout.columns, { currency: "TWD", taxRateBp: 500, withTax: false })).toMatchObject({
      rows: [{ name: "螺帽", unitPrice: 35 }, { name: "墊片", unitPrice: 35 }],
      problems: [{ row: 2, name: "螺絲", problem: "unreadablePrice", value: "1,200" }],
    });
    // In a spreadsheet, a column without a title is one of its own.
    expect(read("品名 | 單價\n螺絲 | 35 | 300").rows).toMatchObject([{ unitPrice: 35 }]);
  });

  it("reads text that a program wrote as a formula", () => {
    const { rows } = read('品名 | 規格 | 單價\n燈泡 | ="0805" | ="100"');
    expect(rows).toMatchObject([{ name: "燈泡", description: "0805", unitPrice: 100 }]);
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
