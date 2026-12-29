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
  return readProducts(layout, layout.columns, { currency: layout.currencies[price] ?? currency, taxRateBp });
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
    // What it costs to buy is not what it is sold for.
    ["Purchase price | Selling price", 2],
    ["Buying price | Selling price", 2],
    ["Supplier price | Customer price", 2],
    ["PurchasesUnitPrice | SalesUnitPrice", 2],
    ["cost_price | sell_price", 2],
    ["购入单价 | 出售单价", 2],
    ["買入價 | 賣出價", 2],
    ["供應商單價 | 客戶單價", 2],
    ["外包單價 | 報價單價", 2],
    ["調漲前單價 | 調漲後單價", 2],
    ["原價 | 折扣價", 2],
    ["單價 | 複價", 1],
    ["Unit price | Extended price", 1],
    ["平均單價 | 售價", 2],
    ["Variant Price | Variant Compare At Price", 1],
    ["批發價(含稅) | 批發價(未稅)", 2],
    ["Gross price | Net price", 2],
  ])("finds the price among %s", (titles, column) => {
    const layout = layoutOf(`品名 | ${titles}\n螺絲 | 100 | 105`);
    expect(layout.columns).toEqual({ ...NONE, name: 0, unitPrice: column });
    expect(layout.priceUnclear).toBe(false);
  });

  it.each([
    "批發價 | 零售價",
    "單價 | 經銷價",
    "單價 | 售價",
    "定價 | 售價",
    "現價 | 新價",
    "Current price | New price",
    "Price 2025 | Price 2026",
    "1-99 件單價 | 100 件以上單價",
    "單價 | 單價",
    "批發價 | 零售價(未稅)",
    "批發價(USD) | 零售價(TWD)",
    "100 片單價 | 500 片單價",
    // Sizes, which could just as well be something else.
    "中杯 | 大杯",
    "S | M",
    // What a customer pays, however it is ordered.
    "市價 | 訂購價",
    "定價 | 預購價",
    "原廠價 | 副廠價",
  ])("leaves it to the user which one of %s it is", (titles) => {
    const layout = layoutOf(`品名 | ${titles}\n螺絲 | 100 | 105`);
    expect(layout.columns).toEqual({ ...NONE, name: 0 });
    expect(layout.priceUnclear).toBe(true);
  });

  it.each([
    "訂購價", "預購價", "網購價", "原廠價", "廠價直銷價", "Catalog price", "Rate/hr", "NT$", "萬元",
    // What an exporter asks for, and what an importer has paid already.
    "FOB Price (USD)", "Unit Price EXW (USD)", "Price (incl. import duty)",
  ])("takes %s for the price when there is no other", (title) => {
    expect(layoutOf(`服務內容 | ${title}\n配管 | 35\n拆除 | 80`)).toMatchObject({ titles: { row: 1 }, columns: { name: 0, unitPrice: 1 }, priceUnclear: false });
    expect(layoutOf(`品名 | 價格表\n配管 | 35`)).toMatchObject({ titles: { row: 1 }, columns: { name: 0, unitPrice: 1 }, priceUnclear: false });
  });

  it.each(["FOB price", "EXW price", "出廠價", "購價"])("takes no %s where there is another price", (title) => {
    expect(layoutOf(`品名 | ${title} | 單價\n螺絲 | 30 | 35`)).toMatchObject({ columns: { name: 0, unitPrice: 2 }, priceUnclear: false });
  });

  it("knows what services call their prices", () => {
    for (const title of ["費用", "收費標準", "工資", "月租", "Fee", "Hourly rate"]) {
      expect(layoutOf(`服務項目 | ${title}\n清潔 | 1500`).columns).toEqual({ ...NONE, name: 0, unitPrice: 1 });
    }
    expect(layoutOf("設備 | 月租 | 押金\n投影機 | 3000 | 5000").columns.unitPrice).toBe(1);
    expect(layoutOf("菜單\n菜名 | 小份 | 大份\n炒飯 | 80 | 100")).toMatchObject({ titles: { row: 2 }, priceUnclear: true });
    // Beside a price they are something else.
    expect(layoutOf("品名 | 單價 | 工資\n配管 | 800 | 1500").columns.unitPrice).toBe(1);
    expect(layoutOf("服務項目 | 收費 | 時數\n家教 | 800 | 2").columns.unitPrice).toBe(1);
  });

  it.each(["材料費 | 工資", "設備費 | 月租", "Setup | Fee", "半天 | 費用", "工資 | 材料"])("does not take a part of what %s come to", (titles) => {
    expect(layoutOf(`項目 | ${titles}\n配管 | 80 | 150`)).toMatchObject({ columns: { unitPrice: null }, priceUnclear: true });
  });

  it.each([
    "單價 | 批發", "定價 | 會員", "定價 | 優惠", "2025年價格 | 2026年", "Price | Members", "單價 | ",
    // What a second price is called has no end to it.
    "定價 | 實售", "定價 | 8折", "定價 | 工程行", "定價 | 含安裝", "牌價 | 成交", "單價 | 整箱", "單價 | 100個", "單價 | 調漲後", "單價 | 甲級",
    "List price | Net", "Price | Contractor", "Price | Bulk", "Price | 10 or more", "Price | 20% off", "Price | New", "Price | 100 pcs", "Price | 2 hours",
    "定價 | 大量", "單價 | 新年度", "Price | Qty 10+", "Price each | Case", "Price | Non-profit",
  ])(
    "asks when numbers that go along with the price may be another one: %p",
    (titles) => {
      const lines = "螺絲 | 100 | 70\n螺帽 | 40 | 30\n軸承 | 1,250 | 990\n扳手 | 600 | 480";
      expect(layoutOf(`品名 | ${titles}\n${lines}`)).toMatchObject({ columns: { name: 0, unitPrice: null }, priceUnclear: true });
      // Other numbers do not.
      const other = "螺絲 | 100 | 500\n螺帽 | 40 | 500\n軸承 | 1,250 | 10\n扳手 | 600 | 24";
      expect(layoutOf(`品名 | ${titles}\n${other}`)).toMatchObject({ columns: { name: 0, unitPrice: 1 }, priceUnclear: false });
    }
  );

  it.each([
    "單價 | 成本", "單價 | 型號", "單價 | 安裝費", "單價 | 庫存", "Price | Cost", "單價 | 毛利", "單價 | 長", "單價 | 年份", "單價 | 每箱", "單價 | 瓦數",
    "單價 | 保固(月)", "單價 | 樓層", "單價 | 電壓", "單價 | 用量", "單價 | 房號", "Price | Vintage", "Price | Lead time", "Price | Hours", "Price | Voltage", "單價 | FOB",
    "費用 | 名額", "費用 | 天", "Fee | Days", "Fee | Users",
  ])("knows that %p is one price only", (titles) => {
    expect(layoutOf(`品名 | 規格 | ${titles}\n螺絲 | M3 | 100 | 70\n螺帽 | M4 | 40 | 30`)).toMatchObject({ columns: { unitPrice: 2 }, priceUnclear: false });
  });

  it.each([
    ["單價 | 會員價\n螺絲 | 35 | ", 1],
    ["會員價 | 單價\n螺絲 |  | 35", 2],
    ["Price | Price unit\nBolt | 35 | each", 1],
    // Without any price yet, the first is as good as the others.
    ["單價 | 會員價\n螺絲", 1],
  ])("only compares columns that have prices in them: %p", (rest, column) => {
    const layout = layoutOf(`品名 | ${rest}`);
    expect(layout.columns).toEqual({ ...NONE, name: 0, unitPrice: column });
    expect(layout.priceUnclear).toBe(false);
  });

  it.each([
    "舊單價", "原價", "底價", "總價", "Total price", "Last price", "進貨價", "Purchase price", "複價",
    // What they paid themselves, in the words of the trade.
    "廠價", "出廠價", "工廠價", "廠商報價", "購價", "進購價", "拿貨價", "批貨價", "叫貨價", "同行價", "到岸價", "出厂价", "Factory price", "Landed price",
  ])("leaves %s to the user", (title) => {
    const layout = layoutOf(`品名 | ${title}\n螺絲 | 35`);
    expect(layout.columns).toEqual({ ...NONE, name: 0 });
    expect(layout.priceUnclear).toBe(true);
  });

  it.each(["庫存", "數量", "條碼", "料號", "價格日期", "Qty", "Weight (kg)", "MOQ"])("does not ask about a price in a list with only %s", (title) => {
    expect(layoutOf(`品名 | ${title}\n螺絲 | 35`)).toMatchObject({ columns: { ...NONE, name: 0 }, priceUnclear: false });
  });

  it.each([
    "60分鐘 | 90分鐘", "1小時 | 2小時", "6入 | 12入", "每包 | 每箱", "年 | 月", "1 公斤 | 5 公斤", "60 minutes | 90 minutes", "100 pcs | 500 pcs", "1 day | 3 days",
  ])("asks which of %p has the price where no other column does", (titles) => {
    expect(layoutOf(`項目 | ${titles}\n腳底按摩 | 800 | 1100\n全身油壓 | 1200 | 1700`)).toMatchObject({ columns: { ...NONE, name: 0 }, priceUnclear: true });
  });

  it("knows titles in simplified characters", () => {
    expect(layoutOf("产品名称 | 规格 | 单位 | 单价 | 币别\n螺丝 | M3 | 包 | 35 | 人民币").columns).toEqual({
      ...NONE, name: 0, description: 1, unit: 2, unitPrice: 3, currency: 4,
    });
  });

  it("asks which of two prices it is that are not written as numbers alone", () => {
    const layout = layoutOf("品名 | 批發價 | 零售價\n螺絲 | 100/包 | 150\n螺帽 | 80/包 | 120");
    expect(layout).toMatchObject({ columns: { unitPrice: null }, priceUnclear: true });
  });

  it("reads titles that go on in a second row", () => {
    const layout = layoutOf("品名 | 規格 | 單價 |  | 單位\n |  | 含稅 | 未稅 | \n膠帶 | 48mm | 105 | 100 | 捲");
    expect(layout.titles?.cells).toEqual(["品名", "規格", "單價 含稅", "單價 未稅", "單位"]);
    expect(layout.columns).toEqual({ ...NONE, name: 0, description: 1, unitPrice: 3, unit: 4 });
    expect(layout.products).toHaveLength(1);
    expect(layoutOf("品名 | 單價\n | (USD)\n軸承 | 12.5").currencies[1]).toBe("USD");
    expect(layoutOf("品名 | 單價\n | (元)\n軸承 | 12.5").products).toHaveLength(1);
    // Titles that are over both rows are in each of them, also those that are not known.
    const over = layoutOf("項次 | 品名 | 倉庫 | 單位 | 單價\n項次 | 品名 | 倉庫 | 單位 | 含稅 | 未稅\n1 | 螺絲 | 台中 | 包 | 105 | 100");
    expect(over.titles?.cells).toEqual(["項次", "品名", "倉庫", "單位", "單價 含稅", "單價 未稅"]);
    expect(over.columns).toEqual({ ...NONE, name: 1, unit: 3, unitPrice: 5 });
    expect(over.products).toHaveLength(1);
    // Two prices under one title are for the user to choose from.
    const kinds = layoutOf("品名 | 規格 | 單價\n品名 | 規格 | 批發 | 零售\n螺絲 | M3 | 70 | 100");
    expect(kinds.titles?.cells).toEqual(["品名", "規格", "單價 批發", "單價 零售"]);
    expect(kinds).toMatchObject({ columns: { name: 0, description: 1, unitPrice: null }, priceUnclear: true });
    // A note below them is none.
    const noted = layoutOf("品名 | 單價\n(以下單價均含稅)\n螺絲 | 105");
    expect(noted).toMatchObject({ titles: { cells: ["品名", "單價"] }, withTax: [true, true] });
    // The first product is not a part of the titles because it has no number yet.
    expect(layoutOf("品名 | 單價\n螺絲 | 缺貨\n螺帽 | 35").products).toHaveLength(2);
    // A product whose name is also a title is none.
    expect(layoutOf("服務 | 另計\n螺絲 | 35").titles).toBeNull();
    expect(layoutOf("品名 | 單價\n服務 | 100").products).toHaveLength(1);
  });

  it("takes the best row for the titles when a heading looks like some", () => {
    const layout = layoutOf("客戶名稱：大發 | 產品價格表\n品名 | 單價\n螺絲 | 35");
    expect(layout.titles?.row).toBe(2);
    // The titles of a second part of the list are not the first ones.
    expect(layoutOf("品名 | 單價\n螺絲 | 35\n品名 | 規格 | 單價\n螺帽 | M3 | 3").titles?.row).toBe(1);
  });

  it.each<[string, string, string[]]>([
    ["2026 年產品價格表", "編號 | 貨品 | 單價", ["1 | 螺絲 | 35", "2 | 螺帽 | 20", "3 | 墊片 | 15", "4 | 鉚釘 | 12"]],
    ["永安裝修\n裝修工程單價表", "編號 | 工程項目 | 單價", ["1 | 拆除 | 35", "2 | 泥作 | 20", "3 | 油漆 | 15", "4 | 木作 | 12"]],
    ["2026 年產品價格表", "料號 | 貨品 | 單價", ["6204 | 軸承 | 35", "6205 | 軸承大 | 20", "6206 | 襯套 | 15", "6207 | 油封 | 12"]],
    ["Bella Beauty Salon\nPrice List 2026", "No. | Treatment | Price", ["1 | Facial | 35", "2 | Massage | 20", "3 | Peeling | 15", "4 | Nails | 12"]],
    ["大發五金行 | 2026 價格表", "編號 | 貨品 | 單價", ["1 | 螺絲 | 35", "2 | 螺帽 | 20", "3 | 墊片 | 15", "4 | 鉚釘 | 12"]],
    ["產品名稱一覽 | 價格表", "編號 | 貨品 | 單價", ["1 | 螺絲 | 35", "2 | 螺帽 | 20", "3 | 墊片 | 15", "4 | 鉚釘 | 12"]],
  ])("does not take the heading %p for the titles", (heading, titles, lines) => {
    const { rows, problems } = read([heading, titles, ...lines].join("\n"));
    expect(rows.map(({ unitPrice }) => unitPrice)).toEqual([35, 20, 15, 12]);
    expect(rows[0].name).toBe(lines[0].split(" | ")[1]);
    expect(problems).toEqual([]);
    // Without any titles below it neither.
    expect(read([heading, ...lines].join("\n")).rows.map(({ unitPrice }) => unitPrice)).toEqual([35, 20, 15, 12]);
  });

  it("reads a list without titles that has a heading and few products", () => {
    const headings = [
      "Price List 2026", "大發五金\n產品價格表", "Prices\nRef | Désignation | Prix HT", "飲料\n號 | 飲品 | 大杯",
      "報價單位：大發公司 | 產品價格表", " | | 產品價格表", " | 以上價格均未稅，如需發票請告知",
    ];
    for (const heading of headings) {
      const { rows } = read(`${heading}\n1 | 紅茶 | 25\n2 | 綠茶 | 30`);
      expect(rows.map(({ name, unitPrice }) => [name, unitPrice])).toEqual([["紅茶", 25], ["綠茶", 30]]);
    }
    // The first column is empty.
    const { rows } = read(" | 本公司保留調整價格的權利\n | 1.1 | 拆除 | 式 | 30000\n | 1.2 | 泥作 | 坪 | 2500");
    expect(rows.map(({ name, unitPrice }) => [name, unitPrice])).toEqual([["拆除", 30000], ["泥作", 2500]]);
  });

  it("finds the names behind the codes of a list without titles", () => {
    for (const [first, second] of [["A-100", "A-101"], ["壹", "貳"], ["(三)", "(四)"], ["1.1", "1.2"], ["B2", "B3"], ["一、", "二、"]]) {
      expect(layoutOf(`${first} | 拆除工程 | 式 | 30000\n${second} | 泥作 | 坪 | 2500`).columns).toEqual({ ...NONE, name: 1, unit: 2, unitPrice: 3 });
    }
    expect(layoutOf("A-100 | 30000\nA-101 | 2500").columns).toEqual({ ...NONE, name: 0, unitPrice: 1 });
    expect(layoutOf("3M 膠帶 | 白色加寬 | 30\nA4 紙 | 五百張一包 | 25").columns).toEqual({ ...NONE, name: 0, description: 1, unitPrice: 2 });
    // What only tells more about a product is none, wherever it is.
    expect(layoutOf("110V 1200W | 吹風機 | 990\n220V 1800W | 快煮壺 | 1290").columns).toEqual({ ...NONE, name: 1, unitPrice: 2 });
    expect(layoutOf("白色 | 吹風機 | 990\n深灰色 | 快煮壺 | 1290").columns).toEqual({ ...NONE, name: 1, unitPrice: 2 });
  });

  it("keeps lines apart that have the same name", () => {
    for (const [first, second, name] of [["A4", "A3", "影印紙"], ["M3", "M4", "螺絲"], ["E27", "E14", "LED 燈泡"], ["XL-20", "XL-30", "手套"]]) {
      for (const titles of ["", "料號 | 品名 | 單價\n"]) {
        const { rows, problems } = read(`${titles}${first} | ${name} | 85\n${second} | ${name} | 170`);
        expect(rows).toMatchObject([{ name, description: first, unitPrice: 85 }, { name, description: second, unitPrice: 170 }]);
        expect(problems).toEqual([]);
      }
    }
    // Where names do that by themselves, a code is no description, and never the numbers of the lines.
    expect(layoutOf("料號 | 品名 | 單價\nM3 | 螺絲 | 35\nM4 | 螺帽 | 40").columns.description).toBeNull();
    expect(layoutOf("編號 | 品名 | 單價\n1 | 螺絲 | 35\n2 | 螺絲 | 40").columns.description).toBeNull();
  });

  it("does not take the numbers of the lines for names", () => {
    expect(layoutOf("項目 | 品名規格 | 單位 | 數量 | 單價\n1 | 配管工程 | 式 | 1 | 12000\n2 | 燈具安裝 | 組 | 10 | 350").columns).toEqual({
      ...NONE, name: 1, unit: 2, unitPrice: 4,
    });
    expect(layoutOf("Item | Description | Price\n1 | Bolt M3 | 35\n2 | Nut | 3").columns).toEqual({ ...NONE, name: 1, unitPrice: 2 });
    expect(layoutOf("項次 | 工程內容 | 單價\n壹 | 拆除 | 30000\n貳 | 泥作 | 80000").columns).toEqual({ ...NONE, name: 1, unitPrice: 2 });
    expect(layoutOf("Ref | Treatment | Price\nA1 | Facial | 35\nA2 | Peeling | 20").columns).toEqual({ ...NONE, name: 1, unitPrice: 2 });
    // Nor above what a quote comes to.
    const lines = "1 | 拆除 | 式 | 1 | 15000 | 15000\n2 | 配管 | 式 | 1 | 28000 | 28000\n合計 |  |  |  |  | 43000\n營業稅5% |  |  |  |  | 2150\n總計 |  |  |  |  | 45150\n備註：訂金 30%";
    expect(read(`項目 | 工程名稱 | 單位 | 數量 | 單價 | 複價\n${lines}`)).toMatchObject({ rows: [{ name: "拆除", unitPrice: 15000 }, { name: "配管", unitPrice: 28000 }], problems: [] });
    expect(layoutOf("項目 | 工程項目 | 單價\n一、拆除\n1 | 隔間拆除 | 1200\n二、泥作\n1 | 砌磚 | 5800\n三、水電\n1 | 插座 | 600").columns).toEqual({ ...NONE, name: 1, unitPrice: 2 });
    // What describes them comes after another name, but is the name when there is none.
    expect(layoutOf("Treatment | Details | Price\nFacial | 60 min | 35\nPeeling | 30 min | 20").columns).toEqual({ ...NONE, name: 0, description: 1, unitPrice: 2 });
    expect(layoutOf("Code | Details | Remarks | Price\nA1 | Facial | new | 35\nA2 | Peeling | | 20").columns).toMatchObject({ name: 1, unitPrice: 3 });
    // A model is what a product is called when there is no other name for it.
    for (const titles of ["型號 | 規格 | 單價", "型號 | 說明 | 單價", "Model | Specification | Price", "Model | Description | Price", "Model | Colour | Price"]) {
      expect(layoutOf(`${titles}\nX100 | 110V | 35\nX200 | 220V | 20`).columns).toEqual({ ...NONE, name: 0, description: 1, unitPrice: 2 });
    }
    expect(layoutOf("No. | 型號 | 售價 | 附註\n1-1 | X100 | 35 | 現貨\n1-2 | X200 | 20").columns).toEqual({ ...NONE, name: 1, description: 3, unitPrice: 2 });
    expect(layoutOf("Description | Model | Price\nBolt | X100 | 35").columns).toEqual({ ...NONE, name: 0, description: 1, unitPrice: 2 });
    expect(layoutOf("Room type | Details | Rate/hr\nSuite | 20 m2 | 35").columns).toEqual({ ...NONE, name: 0, description: 1, unitPrice: 2 });
    expect(layoutOf("項目 | 型號 | 單價\n一 | X100 | 35\n二 | X200 | 20").columns).toEqual({ ...NONE, name: 1, unitPrice: 2 });
    // Unless there is nothing else, or they are what the products are called.
    expect(layoutOf("料號 | 單價\nA-100 | 120\nA-200 | 130").columns).toEqual({ ...NONE, name: 0, unitPrice: 1 });
    expect(layoutOf("Item | Price\n6204 | 120\n6205 | 130").columns).toEqual({ ...NONE, name: 0, unitPrice: 1 });
    expect(layoutOf("品名 | 廠牌 | 單價\n6204 | SKF | 120").columns).toEqual({ ...NONE, name: 0, description: 1, unitPrice: 2 });
  });

  it("finds the names in the tables of quotes and shops", () => {
    expect(layoutOf("No. | Description | Qty | Unit | Unit price | Amount\n1 | Bolt M3 | 10 | pcs | 35 | 350").columns).toEqual({
      ...NONE, name: 1, unit: 3, unitPrice: 4,
    });
    expect(layoutOf("Title | SKU | Variant Price | Cost per item\nBolt | A1 | 35 | 20").columns).toEqual({ ...NONE, name: 0, unitPrice: 2 });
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

  it("does not guess between numbers without titles", () => {
    // The quantity, the price and what they come to; or the price and the stock.
    for (const line of ["螺絲 | 10 | 100 | 1000", "螺絲 | 35 | 500", "螺絲 | NT$35 | NT$33"]) {
      const layout = layoutOf(line);
      expect(layout.columns).toEqual({ ...NONE, name: 0 });
      expect(layout.priceUnclear).toBe(true);
    }
    const commas = readLayout(parseText("螺絲,1,200\n螺帽,2,300"), "TWD");
    expect([commas.columns.unitPrice, commas.priceUnclear]).toEqual([null, true]);
    // Numbers of the lines are none.
    expect(layoutOf("1 | 螺絲\n2 | 螺帽")).toMatchObject({ columns: { ...NONE, name: 1 }, priceUnclear: false });
    expect(layoutOf("螺絲 | US$1.2 | NT$35").columns).toEqual({ ...NONE, name: 0, unitPrice: 2 });
  });

  it("counts the dash of an empty price as nothing", () => {
    // Few have a special price, but the user is to say which of the two goes on quotes.
    const list = "品名 | 單價 | 特價\n螺絲 | 35 | NT$ -\n螺帽 | 3 | -\n軸承 | 120 | 99";
    expect(layoutOf(list)).toMatchObject({ columns: { name: 0, unitPrice: null }, priceUnclear: true });
    expect(layoutOf(list.replace("99", "-"))).toMatchObject({ columns: { name: 0, unitPrice: 1 }, priceUnclear: false });
    expect(layoutOf("螺絲 | - | 35\n螺帽 | - | 3").columns).toEqual({ ...NONE, name: 0, unitPrice: 2 });
    // A product without a price is no free one.
    expect(read("品名 | 單價\n螺絲 | NT$ -\n螺帽 | 0")).toMatchObject({
      rows: [{ name: "螺帽", unitPrice: 0 }],
      problems: [{ row: 2, problem: "missingPrice" }],
    });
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
    "Gross price", "Price including shipping and VAT", "單價(含發票)", "單價(不含運含發票)", "Price (VAT is included)",
    "單價（含運費及營業稅）", "單價(不含安裝，營業稅已內含)", "單價（已加計營業稅）", "單價(含稅外加運費)", "Price (excl. delivery, VAT incl.)",
  ])("finds it by the title %p", (title) => {
    expect(said(title)).toBe(true);
  });

  it.each([
    "未稅單價", "單價(未稅)", "單價(不含稅)", "單價（未含稅）", "單價(不含5%稅)", "含運未稅價", "稅前單價", "單價(稅外加)", "單價（稅金另計）", "單價(未稅/NT$)",
    "单价(未税)", "Price (excl. VAT)", "Price ex. VAT", "Price before tax", "Price + 5% GST", "Price without tax", "Price (not incl. tax)", "Price (VAT not included)",
    "單價(不含發票)", "單價（未含統一發票）", "單價(發票另加5%)", "單價(無發票)", "Price (VAT extra)", "Price (including delivery but not VAT)",
    "單價(含安裝、營業稅5%另計)", "單價（含運，營業稅(5%)外加）", "單價(未稅 含運費)", "單價(含運費 稅金由買方負擔)", "單價(稅自付)", "Price (incl. delivery, VAT 5% is charged separately)",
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
    ["以上價格不含發票\n品名 | 單價\n螺絲 | 100", false],
    ["以上價格不附發票\n品名 | 單價\n螺絲 | 100", false],
    ["發票外加 5%\n品名 | 單價\n螺絲 | 100", false],
    // Once a list says that its prices have tax in them, invoices are another matter.
    ["以上價格均含稅，如不需發票請告知\n品名 | 單價\n螺絲 | 105", true],
    ["以上價格均含稅，不需發票者可折讓\n品名 | 單價\n螺絲 | 105", true],
    ["以上價格含稅，未附發票者恕不退換\n品名 | 單價\n螺絲 | 105", true],
    ["含稅價，恕不另開發票\n品名 | 單價\n螺絲 | 105", true],
    ["以上價格皆含稅。退換貨請附發票，無發票恕不受理\n品名 | 單價\n螺絲 | 105", true],
    ["以上價格均含稅\n恕不開立發票\n品名 | 單價\n螺絲 | 105", true],
    // And so are delivery, other sizes and the like.
    ["以上價格含稅、運費另加\n品名 | 單價\n螺絲 | 105", true],
    ["品名 | 單價\n螺絲 | 105\n以上價格含稅 大量訂購另議", true],
    ["All prices include VAT - custom sizes on request\nItem | Price\nBolt | 105", true],
    ["Prices include VAT if not stated otherwise\nItem | Price\nBolt | 105", true],
    ["以上價格含運費、安裝費及營業稅\n品名 | 單價\n螺絲 | 105", true],
    ["以上價格不含運費、安裝費及營業稅\n品名 | 單價\n螺絲 | 100", false],
    ["含稅加 5%\n品名 | 單價\n螺絲 | 100", false],
    ["品名 | 單價\n螺絲 | 100\n以上未稅，含稅+5%", false],
    ["含稅價 另議\n品名 | 單價\n螺絲 | 105", null],
    ["以上價格 如需含稅 請來電\n品名 | 單價\n螺絲 | 105", null],
    ["含營業稅申報服務\n品名 | 單價\n螺絲 | 105", null],
    ["如不需發票請告知\n品名 | 單價\n螺絲 | 105", null],
    ["退換貨請附發票，無發票恕不受理\n品名 | 單價\n螺絲 | 105", null],
    ["以上報價含安裝及運費、營業稅5%另計\n品名 | 單價\n螺絲 | 100", false],
    ["本報價含基本安裝與測試（營業稅 5% 另計）\n品名 | 單價\n螺絲 | 100", false],
    ["含設計費用 稅金由買方負擔\n品名 | 單價\n螺絲 | 100", false],
    ["含運費 營業稅另行加收\n品名 | 單價\n螺絲 | 100", false],
    ["不含安裝，營業稅已內含\n品名 | 單價\n螺絲 | 105", true],
    ["以上價格已加計 5% 營業稅\n品名 | 單價\n螺絲 | 105", true],
    ["以上總價均含稅\n品名 | 單價\n螺絲 | 105", true],
    ["以上報價含 5% VAT\n品名 | 單價\n螺絲 | 105", true],
    ["Prices include installation - VAT 5% is charged separately\nItem | Price\nBolt | 100", false],
    ["Prices incl. VAT - excluding delivery\nItem | Price\nBolt | 105", true],
    ["All prices include parts, labour & VAT\nItem | Price\nBolt | 105", true],
    ["Prices include delivery, installation and 5% VAT.\nItem | Price\nBolt | 105", true],
    ["Prices include delivery, but not installation and VAT\nItem | Price\nBolt | 100", null],
    ["Prices include delivery, and VAT is extra\nItem | Price\nBolt | 100", false],
    ["Prices include delivery. VAT is extra.\nItem | Price\nBolt | 100", false],
    ["Prices include shipping but not VAT\nItem | Price\nBolt | 100", false],
    ["Prices include UK delivery and are subject to VAT\nItem | Price\nBolt | 100", false],
    ["Prices include delivery; 20% VAT will be added\nItem | Price\nBolt | 100", false],
    ["Prices incl. VAT. Delivery is extra.\nItem | Price\nBolt | 105", true],
    ["VAT is already included in all prices\nItem | Price\nBolt | 105", true],
    // What a quote adds up to at its end, or at its head, says nothing about its prices.
    ["品名 | 數量 | 單價 | 金額\n螺絲 | 10 | 100 | 1000\n小計 |  |  | 1000\n營業稅 5% |  |  | 50\n總計(含稅) |  |  | 1050", null],
    ["總計(含稅) | NT$1,050\n品名 | 單價\n螺絲 | 100", null],
    ["品名 | 單價\n螺絲 | 100\n總計(含稅)：1,050 元", null],
    // Notes with a number before them are still notes.
    ["品名 | 規格 | 單價\n螺絲 | M3 | 105\n1 | 以上價格含稅\n2 | 交期 7 天", true],
  ])("finds it in the notes of %p", (text, expected) => {
    const layout = layoutOf(text);
    expect(layout.withTax[layout.columns.unitPrice!]).toBe(expected);
  });

  it("does not take long over cells made to", () => {
    const started = performance.now();
    readLayout(parseText(`${"incl ".repeat(200_000)}\n${"含".repeat(200_000)}\nItem\tPrice\nBolt\t35`), "TWD");
    expect(performance.now() - started).toBeLessThan(2000);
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

  it.each<[string, number]>([
    ["應稅內含", 1000],
    ["內含", 1000],
    ["稅內含", 1000],
    ["5% 內含", 1000],
    ["內含(5%)", 1000],
    ["應稅外加", 1050],
    ["外加 5%", 1050],
    ["應稅", 1050],
    ["是", 1050],
  ])("reads %p beside a price of 1050, in a column about tax", (cell, price) => {
    expect(read(`品名 | 單價 | 稅別\n甲 | 1050 | ${cell}`).rows).toMatchObject([{ unitPrice: price, isTaxable: true }]);
    // The titles for this are many; only some also say whether there is any tax.
    expect(read(`品名 | 單價 | 營業稅\n甲 | 1050 | ${cell}`).rows).toMatchObject([{ unitPrice: price }]);
  });

  it.each<[string, string, string]>([
    ["是否含稅", "是", "否"], ["含稅", "V", ""], ["含稅", "✓", "✗"], ["含稅", "○", "×"], ["含稅", "√", ""], ["含稅與否", "是", "否"], ["含不含稅", "是", "否"], ["含稅(Y/N)", "Y", "N"],
    ["稅別", "含", "未"], ["含/未稅", "含", "未"], ["未稅", "否", "是"], ["備註", "含稅，現貨", "未稅，現貨"], ["備註", "現貨 含稅", "現貨"],
    ["VAT included", "Yes", "No"], ["Tax incl.?", "Y", "N"], ["VAT", "inc", "ex"], ["Tax", "included", "extra"], ["Notes", "incl. VAT, in stock", "in stock"],
  ])("knows from a column %p with %p and %p which prices have it in them", (title, yes, no) => {
    const { rows, problems, saysWithTax } = read(`品名 | 單價 | ${title}\n甲 | 105 | ${yes}\n乙 | 200 | ${no}\n丙 | 210 | ${yes}`);
    expect([rows.map(({ unitPrice }) => unitPrice), problems, saysWithTax]).toEqual([[100, 200, 200], [], true]);
  });

  it("takes a 1 for a tick only where it is no price", () => {
    expect(read("品名 | 單價 | 含稅\n甲 | 105 | 1\n乙 | 200 | 0").rows.map(({ unitPrice }) => unitPrice)).toEqual([100, 200]);
    expect(read("品名 | 單價 | 含稅\n墊片 | 1 | 1\n螺絲 | 100 | 105").rows.map(({ unitPrice }) => unitPrice)).toEqual([1, 100]);
    expect(read("品名 | 單價 | 含稅價\n墊片 | 1 | 1").rows.map(({ unitPrice }) => unitPrice)).toEqual([1]);
  });

  it("keeps what else a remark says", () => {
    const descriptions = (remark: string) => read(`品名 | 單價 | 備註\n甲 | 105 | ${remark}`).rows.map(({ unitPrice, description }) => [unitPrice, description]);
    expect(descriptions("含稅，現貨")).toEqual([[100, "現貨"]]);
    expect(descriptions("白色、含稅、含運")).toEqual([[100, "白色、含運"]]);
    expect(descriptions("現貨 含稅")).toEqual([[100, "現貨"]]);
    expect(descriptions("incl. VAT, in stock")).toEqual([[100, "in stock"]]);
    expect(descriptions("未稅，現貨")).toEqual([[105, "未稅，現貨"]]);
  });

  it("does not take yes and no for more than they say", () => {
    // Whether something is taxed is another question, and so is which of the two "yes" stands for.
    for (const title of ["是否應稅", "是否開發票", "含稅/未稅", "營業稅"]) {
      expect(read(`品名 | 單價 | ${title}\n甲 | 105 | 是\n乙 | 210 | 是`)).toMatchObject({ rows: [{ unitPrice: 105 }, { unitPrice: 210 }], saysWithTax: false });
    }
  });

  it("does not take such a word in another column for the tax", () => {
    expect(read("品名 | 單價 | 電池\n手電筒 | 1050 | 內含").rows[0].unitPrice).toBe(1050);
  });

  it("takes out the rate that the list says", () => {
    const layout = layoutOf("Item | Price incl. 20% VAT | Trade price\nBolt | 120 | 100");
    expect(layout.taxRates).toEqual([null, 20, null]);
    expect(layoutOf("以下價格含 5% 營業稅\n品名 | 單價\n螺絲 | 105").taxRates[1]).toBe(5);
    expect(layoutOf("品名 | 單價(未稅，5%外加)\n螺絲 | 105").taxRates[1]).toBeNull();
  });

  it.each<[string, number | null]>([
    ["以上價格含稅 5%，訂金 30%", 5],
    ["單價含稅(8%)", 8],
    ["含營業稅 5% 內含", 5],
    ["含5%營業稅及10%服務費", 5],
    ["All prices include VAT at 20%", 20],
    ["Prices include 20% VAT and 5% packing", 20],
    ["以上含稅5% 交期 7 天", 5],
    ["訂金 30% 稅金已含", null],
    // Percentages of something else, whatever stands between them.
    ["以上價格含稅及10%服務費", null],
    ["以上價格含稅 10% 服務費另計", null],
    ["以上報價含稅、訂金 30%、驗收後付清", null],
    ["以上報價含稅 訂金30% 尾款70%", null],
    ["※以上含稅價・付款：簽約 40% 完工 60%", null],
    ["以上為含稅價 現金付款另有 3% 折扣", null],
    ["Prices include VAT and 50% deposit is required", null],
    ["Prices include 10% service charge and VAT", null],
    ["Prices incl. VAT 50% deposit with order", null],
    ["All prices 20% off incl. VAT", null],
  ])("takes a percentage for the tax only where it says so: %p", (note, rate) => {
    const layout = layoutOf(`${note}\n品名 | 單價\n螺絲 | 105`);
    expect([layout.withTax[1], layout.taxRates[1]]).toEqual([true, rate]);
  });

  it("does what the user says for the whole list", () => {
    const text = "品名 | 單價 | 備註\n甲 | 105 | 含稅\n乙 | 210 | 未稅\n丙 | 315";
    const layout = layoutOf(text);
    const prices = (withTax?: boolean) => {
      const { rows, saysWithTax } = readProducts(layout, layout.columns, { currency: "TWD", taxRateBp: 500, withTax });
      expect(saysWithTax).toBe(true);
      return rows.map(({ unitPrice }) => unitPrice);
    };
    expect(prices()).toEqual([100, 210, 315]);
    // All that do not say themselves that there is none in them.
    expect(prices(true)).toEqual([100, 210, 300]);
    expect(prices(false)).toEqual([105, 210, 315]);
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
    ["Unit: USD\nItem | Price\nBearing | 12.5", "USD"],
    ["(US$)\nItem | Price\nBearing | 12.5", "USD"],
    ["All amounts in US dollars\nItem | Price\nBearing | 12.5", "USD"],
    ["另有美金價格\n品名 | 單價\n軸承 | 400", null],
    ["美金價格另計\n品名 | 單價\n軸承 | 400", null],
    ["本產品以美金計價進口，價格隨匯率調整\n品名 | 單價\n軸承 | 400", null],
    ["Prices in TWD; USD prices available\nItem | Price\nBearing | 400", "TWD"],
    ["品名 | 單價\n軸承 | 12.5\n以上以歐元計價", "EUR"],
    ["匯率：1 USD = 31.5 價格每週更新\n品名 | 單價\n軸承 | 400", null],
    ["美金匯款帳號 0123\n品名 | 單價\n軸承 | 400", null],
    ["如需美金報價，請洽業務\n品名 | 單價\n軸承 | 400", null],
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

  it("reads prices in thousands", () => {
    expect(read("品名 | 單價(千元)\n沖床 | 1,250\n模具 | 35.5\n零件 | 0.0355\n維修 | 面議").rows.map(({ unitPrice }) => unitPrice)).toEqual([
      1250000, 35500, 35.5, null,
    ]);
    expect(read("單位：新台幣仟元\n品名 | 單價\n沖床 | 1.005").rows[0].unitPrice).toBe(1005);
    expect(read("品名 | 單價(萬元)\n廠房 | 350").rows[0].unitPrice).toBe(3500000);
    expect(read("品名 | 單價(萬元/坪)\n店面 | 85").rows[0].unitPrice).toBe(850000);
    expect(read("車款 | 售價(萬)\n轎車 | 85.9").rows[0].unitPrice).toBe(859000);
    expect(read("Item | Price (NT$'000)\nPress | 1,250").rows[0].unitPrice).toBe(1250000);
  });

  it.each<[string, number]>([
    ["單價(以千元計)", 1000], ["單價(千元計)", 1000], ["單價(千元整)", 1000], ["單價【千元】", 1000], ["千元單價", 1000], ["單價（單位為千元）", 1000],
    ["售價（萬元起）", 10000], ["售價(NT$萬)", 10000], ["售價（萬/坪）", 10000], ["單價(百萬元)", 1000000], ["單價(千美元)", 1000], ["萬元", 10000],
    ["Price (NT$ thousand)", 1000], ["Price (in thousand NTD)", 1000], ["Price (NT$ 000)", 1000], ["Price (1,000 NTD)", 1000], ["Price, NT$ thousands", 1000],
  ])("reads the prices below %p in it", (title, scale) => {
    const { rows } = read(`品名 | ${title}\n沖床 | 1.25`);
    expect(rows[0]).toMatchObject({ name: "沖床", unitPrice: 1.25 * scale });
  });

  it("reads what stands for the cell above in what that is in", () => {
    const layout = layoutOf("品名 | 單價(千元)\n沖床 | 1250000\n模具 | 同上\n零件 | 35\n螺絲 | 〃");
    layout.products[0].inFull = [1];
    const sheet = [{ row: 1, cells: ["品名", "單價(千元)"] }, ...layout.products.map(({ cells }, index) => ({
      row: index + 2, cells: index % 2 ? [cells[0], "同上"] : cells, ...(index === 0 ? { inFull: [1] } : {}),
    }))];
    const { columns } = readLayout(sheet, "TWD");
    expect(readProducts(readLayout(sheet, "TWD"), columns, { currency: "TWD", taxRateBp: 500 }).rows.map(({ unitPrice }) => unitPrice)).toEqual([
      1250000, 1250000, 35000, 35000,
    ]);
  });

  it.each([
    "單位：千元", "單位：千元 未稅", "(金額單位：新台幣仟元，未稅)", "新台幣千元", "以上價格以千元計", "單位為千元，訂購滿 3 萬元免運",
    "Prices are in NT$ thousands", "NT$ in thousands", "All prices in thousands of NT$",
    "以上金額單位均為千元", "單位皆為千元", "單位：新台幣/千元", "單位-千元", "單位＝千元", "Unit: NT$ thousands", "Unit: NTD'000", "Currency: NTD (thousands)",
  ])("reads the prices in thousands where a note says %p", (note) => {
    expect(read(`${note}\n品名 | 單價\n沖床 | 35`)).toMatchObject({ rows: [{ unitPrice: 35000 }], scale: 1000 });
  });

  it.each([
    "千元以下商品",
    "單位：新台幣元，訂購滿 1 萬元免運費",
    "單位：元（滿3千元免運）",
    "單位：元；最低出貨金額 5千元",
    "以上單位為新台幣元，未滿 3 千元須加收運費",
    "訂單滿萬元免運，出貨單位以箱計",
    "計價單位：支，千元以上享 95 折",
    "單位：元，單筆十萬元以上另有優惠",
    "最低訂購單位：千元",
    "單位：千張",
    "Sold in thousands",
    "Prices per thousand pieces",
    "Minimum order 10 thousand NTD",
  ])("does not take an amount for the unit of the prices: %p", (note) => {
    expect(read(`${note}\n品名 | 單價\n螺絲 | 35`)).toMatchObject({ rows: [{ unitPrice: 35 }], scale: 1 });
    expect(read(`品名 | 單價\n螺絲 | 35\n${note}`).rows[0].unitPrice).toBe(35);
  });

  it("does not take an amount in a title for its unit either", () => {
    for (const title of ["單價(滿萬元免運)", "單價（訂購滿 3 千元）", "單價(千元以上)", "單價(每千張)", "Price per thousand", "Price (1,000 pcs)", "單價(K)"]) {
      expect(read(`品名 | ${title}\n螺絲 | 35`).rows[0].unitPrice).toBe(35);
    }
  });

  it("leaves prices in thousands as they are when the user says so, and cells that are in full", () => {
    const layout = layoutOf("品名 | 單價(千元)\n沖床 | 1250\n模具 | 35500");
    layout.products[1].inFull = [1];
    const prices = (multiply?: boolean) => {
      const { rows, scale } = readProducts(layout, layout.columns, { currency: "TWD", taxRateBp: 0, multiply });
      expect(scale).toBe(1000);
      return rows.map(({ unitPrice }) => unitPrice);
    };
    expect(prices()).toEqual([1250000, 35500]);
    expect(prices(false)).toEqual([1250, 35500]);
    layout.products[0].inFull = [1];
    expect(readProducts(layout, layout.columns, { currency: "TWD", taxRateBp: 0 }).scale).toBe(1);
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
      saysWithTax: false,
      scale: 1,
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

  it("does not take what a quote comes to for a product", () => {
    const quote = "品名 | 單價\n螺絲 | 35\n稅務諮詢 | 3000\n合計 | 3035\n營業稅 5% | 152\n總計（含稅） | 3187";
    expect(read(quote)).toMatchObject({
      rows: [{ name: "螺絲" }, { name: "稅務諮詢" }],
      problems: [{ row: 4, problem: "notAProduct" }, { row: 5, problem: "notAProduct" }, { row: 6, problem: "notAProduct" }],
    });
    expect(read("Item | Price\nBolt | 35\nTotal station rental | 900\nSubtotal | 935\nVAT (5%) | 47\nGrand Total: | 982").rows).toMatchObject([
      { name: "Bolt" }, { name: "Total station rental" },
    ]);
    // Beside the names too.
    expect(read("品名 | 單位 | 數量 | 單價\n螺絲 | 包 | 1 | 35\n |  | 合計 | 35")).toMatchObject({ rows: [{ name: "螺絲" }], problems: [{ row: 3, name: "合計", problem: "notAProduct" }] });
  });

  it.each([
    "合計新台幣", "未稅合計", "含稅總計", "拆除工程 小計", "總計：NT$", "5%營業稅", "加值營業稅", "稅額（5%）", "應付總額", "本次應付金額", "專案優惠價", "訂金50%", "尾款", "第一期款",
    "Total excl. VAT", "Total incl. VAT", "Total (USD)", "Total ex. tax", "Net total", "Total payable", "Total amount due", "Amount due", "Hardware subtotal", "VAT @ 20%", "20% VAT", "Sales tax 8.5%", "50% deposit", "Discount (10%)",
  ])("knows that %p is what a quote comes to or how it is paid", (name) => {
    expect(read(`品名 | 單價\n螺絲 | 35\n${name} | 100`)).toMatchObject({ rows: [{ name: "螺絲" }], problems: [{ row: 3, problem: "notAProduct" }] });
  });

  it.each([
    "稅務申報", "營業稅申報", "VAT return", "Tax advice", "Total Gym", "Total kit", "Total body massage", "Discount card", "Deposit box", "Net curtain", "運費", "成交簽約服務", "優惠券", "總計報表設計",
  ])("knows that %p is something to sell", (name) => {
    expect(read(`品名 | 單價\n${name} | 100`)).toMatchObject({ rows: [{ name }], problems: [] });
  });

  it("takes products without a fixed price", () => {
    expect(read("品名 | 單價\n教育訓練 | 面議\n螺絲 | 35")).toEqual({
      rows: [
        { row: 2, name: "教育訓練", unitPrice: null, currency: "TWD" },
        { row: 3, name: "螺絲", unitPrice: 35, currency: "TWD" },
      ],
      problems: [],
      saysWithTax: false,
      scale: 1,
    });
  });

  it("does not take a part for the price where a comma split it", () => {
    const layout = readLayout(parseText("品名,單位,單價\n螺絲,個,1,200\n螺帽,個,35\n墊片,個,35,,300\n"), "TWD");
    expect(readProducts(layout, layout.columns, { currency: "TWD", taxRateBp: 500 })).toMatchObject({
      rows: [{ name: "螺帽", unitPrice: 35 }, { name: "墊片", unitPrice: 35 }],
      problems: [{ row: 2, name: "螺絲", problem: "unreadablePrice", value: "1,200" }],
    });
    // Nor where the row is no longer than its titles, but there are words in the others.
    for (const [titles, line] of [["品名,單價,備註", "墊片,20,小"], ["品名,單價,", "墊片,20,"], ["品名,單價,單位", "墊片,20,包"], ["品名,單價,規格", "墊片,20,M3"]]) {
      const split = readLayout(parseText(`${titles}\n螺絲,1,200\n${line}`), "TWD");
      expect(readProducts(split, split.columns, { currency: "TWD", taxRateBp: 500 })).toMatchObject({
        rows: [{ name: "墊片", unitPrice: 20 }],
        problems: [{ row: 2, name: "螺絲", problem: "unreadablePrice", value: "1,200" }],
      });
    }
    // Even when it would be a price like the others without that: a generator is not to be had for 12.
    for (const [titles, ...lines] of [
      ["品名,單價,備註", "螺絲,35,一包", "螺帽,20,", "墊片,15"], ["Item,Price,Notes", "Screws,35,box", "Nuts,20,"], ["品名,單價,規格", "螺絲,35,M3", "螺帽,20,M4"],
      ["品名,單價,備註", "螺絲,35,一包", "冷氣,28000,含安裝"], ["品名,單價,單位", "螺絲,35,包", "冷氣,28000,台"],
    ]) {
      const list = readLayout(parseText([titles, ...lines, "發電機,12,500"].join("\n")), "TWD");
      const { rows, problems } = readProducts(list, list.columns, { currency: "TWD", taxRateBp: 500 });
      expect(rows).toHaveLength(lines.length);
      expect(problems).toMatchObject([{ name: "發電機", problem: "unreadablePrice", value: "12,500" }]);
    }
    // The hundreds of a number are no count.
    const machines = readLayout(parseText("品名,單價,庫存\n發電機,12,500\n沖床,35,000\n電鑽,1,050"), "TWD");
    expect(readProducts(machines, machines.columns, { currency: "TWD", taxRateBp: 500 }).rows).toEqual([]);
    const press = readLayout(parseText("品名,單價,數量\n沖床,1,200\n模具,350,10\n夾具,80,20"), "TWD");
    expect(readProducts(press, press.columns, { currency: "TWD", taxRateBp: 500 })).toMatchObject({ rows: [{ unitPrice: 350 }, { unitPrice: 80 }], problems: [{ value: "1,200" }] });
    // Who writes 12500 for one does not write 12,500 for another, who uses quotes does so for each, and some columns are for numbers.
    for (const [titles, ...lines] of [
      ["品名,單價,規格", "螺絲,35,100", "發電機,12500,5KW"], ["品名,單價,備註", "螺絲,35,100", '發電機,"12,500",'], ["品名,單價,備註", "螺絲,35,100", '"螺帽, M3",20,'], ["品名,單價,箱入數", "螺絲,35,100", "螺帽,20,200支"],
      ["品名,單價,成本", "螺絲,35,200", "螺帽,20,-"], ["Item,Price,Unit cost", "Bolt,35,100"], ["品名,單價,料號", "螺絲,35,001", "螺帽,20,002"],
    ]) {
      const list = readLayout(parseText([titles, ...lines].join("\n")), "TWD");
      const { rows, problems } = readProducts(list, list.columns, { currency: "TWD", taxRateBp: 500 });
      expect([rows[0]?.unitPrice, problems]).toEqual([35, []]);
    }
    // What a shop has of it, or the number of a model, is none.
    for (const titles of ["品名,單價,庫存", "品名,單價,型號"]) {
      const own = readLayout(parseText(`${titles}\n軸承,35,608\n軸承大,120,6204`), "TWD");
      expect(readProducts(own, own.columns, { currency: "TWD", taxRateBp: 500 }).rows).toMatchObject([{ unitPrice: 35 }, { unitPrice: 120 }]);
    }
    // In a spreadsheet, a column without a title is one of its own.
    expect(read("品名 | 單價\n螺絲 | 35 | 300").rows).toMatchObject([{ unitPrice: 35 }]);
  });

  it("reads what stands for the cell above it", () => {
    expect(read("品名 | 規格 | 單位 | 單價 | 備註\n螺絲 | M3 | 包 | 105 | 含稅\n〃 | M4 | 〃 | 210 | 同上\n同上 | M5 | \" | 〃 | 同上").rows).toMatchObject([
      { name: "螺絲", description: "M3", unit: "包", unitPrice: 100 },
      { name: "螺絲", description: "M4", unit: "包", unitPrice: 200 },
      { name: "螺絲", description: "M5", unit: "包", unitPrice: 200 },
    ]);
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
