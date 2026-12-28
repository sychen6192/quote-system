// Turns a table from a spreadsheet into products for the price list: finds
// out which column is what, reads the cells and says what it could not read.
// Pure and client-safe; what is new or changed is up to services/price-list.
import { isSupportedCurrency } from "@/lib/currencies";
import { currencyFractionDigits, fromCents, toCents, withoutTax } from "@/lib/money";
import {
  MAX_PRODUCT_NAME_LENGTH,
  MAX_PRODUCT_TEXT_LENGTH,
  MAX_UNIT_LENGTH,
  MAX_UNIT_PRICE,
  hasAtMostDecimals,
} from "@/lib/schemas/fields";
import type { ProductImportRow } from "@/lib/schemas/product";
import type { SheetRow } from "@/lib/spreadsheet";

export const PRODUCT_COLUMNS = ["name", "description", "unit", "unitPrice", "currency", "isTaxable"] as const;
export type ProductColumn = (typeof PRODUCT_COLUMNS)[number];

/** Which column of the table holds what (0-based); null: none does. */
export type ColumnMap = Record<ProductColumn, number | null>;

const NO_COLUMNS: ColumnMap = {
  name: null,
  description: null,
  unit: null,
  unitPrice: null,
  currency: null,
  isTaxable: null,
};

/** The one value they all have, or null when they differ or there is none. */
function theOnly<T>(values: (T | null)[]): T | null {
  const [value, ...others] = new Set(values.filter((entry) => entry !== null));
  return value !== undefined && others.length === 0 ? value : null;
}

const texts = (cells: string[]) => cells.map((cell) => cell.trim()).filter(Boolean);

// --- Words -------------------------------------------------------------------

// Lists from suppliers in China have the same words in simplified characters.
const SIMPLIFIED = "单价称产项务报钱计销说规号内备币别种货应税课进总编码类旧欧韩镑铢议询电请购买卖采发调涨变复额开统无万圆后运费营业厂资标准满达过数几库条话时";
const TRADITIONAL = "單價稱產項務報錢計銷說規號內備幣別種貨應稅課進總編碼類舊歐韓鎊銖議詢電請購買賣採發調漲變複額開統無萬圓後運費營業廠資標準滿達過數幾庫條話時";

/** For comparing: half-width, lower case and traditional characters; no title, price or note goes on for longer. */
const normal = (text: string) =>
  text
    .slice(0, 1000)
    .normalize("NFKC")
    .toLowerCase()
    .replace(new RegExp(`[${SIMPLIFIED}]`, "g"), (char) => TRADITIONAL[SIMPLIFIED.indexOf(char)]);

// Column titles as price lists have them, the most telling first. Compared
// with titleKey(), so "單價（未稅）" and "Unit price *" are found too.
const TITLES: Record<ProductColumn, readonly string[]> = {
  name: [
    "品名", "產品名稱", "商品名稱", "品項名稱", "項目名稱", "服務名稱", "產品", "商品", "品項", "名稱", "項目", "服務項目", "服務",
    "貨名", "菜名", "設備", "材料", "工項", "課程", "方案",
    "productname", "itemname", "servicename", "name", "product", "item", "service", "title",
  ],
  unitPrice: [
    "未稅單價", "未稅售價", "未稅價", "單價", "售價", "定價", "牌價", "建議售價", "價格", "報價", "價錢", "價目",
    "unitprice", "price", "listprice", "rate", "未稅", "含稅",
  ],
  unit: ["單位", "計價單位", "銷售單位", "unit", "units", "uom"],
  description: [
    "說明", "規格說明", "產品說明", "商品說明", "規格", "產品規格", "規格型號", "型號規格", "描述", "型號", "內容", "備註", "備注",
    "description", "specification", "specifications", "specs", "spec", "details", "notes",
    "尺寸", "顏色", "廠牌", "品牌", "size", "model", "color", "colour", "brand",
  ],
  currency: ["幣別", "幣種", "貨幣", "currency"],
  isTaxable: ["應稅", "課稅", "是否應稅", "是否課稅", "課稅別", "稅別", "taxable", "tax"],
};

// Longer titles: "2026 建議售價", "經銷價", "產品中文名稱".
const NAME_PART = /品名|名稱|產品|商品|貨品|品項|項目|product|item/;
const NOT_A_NAME =
  /編號|代號|代碼|料號|品號|貨號|分類|類別|類型|價|成本|數量|code|number|no\b|id\b|sku|category|type|price|\b(?:cost|qty|quantity|per)\b/;
const PRICE_PART = /單價|售價|定價|價格|價$|price/;
const NOT_THE_PRICE = new RegExp(
  [
    // What it costs to buy.
    "成本|進價|進貨|採購|買價|買入|購入|收購|供應商|外包|發包|底價|purchase|\\b(?:cost|buy|buying|supplier|vendor|procurement)\\b",
    "廠價|出廠|廠商(?:報|單|售)?價|(?<![團加惠])購價|拿貨|批貨|叫貨|進口價|到岸|同行",
    "\\b(?:factory|landed|fob|cif|exw|ex[- ]?works|import|paid\\s+price|price\\s+paid)\\b",
    // What it used to cost.
    "舊|原價|原(?:售|單|定)價|上次|前次|去年|(?:調整|調漲|調降|調價|漲價|變更)前|\\b(?:old|previous|prev|last|former|was|compare)\\b",
    "最低|最高|平均|\\b(?:average|avg|lowest|highest|minimum|min|maximum|max)\\b\\W*(?:\\w+\\s+)?price",
    // What several come to, or what comes off.
    "小計|合計|總價|總計|複價|金額|折扣(?!後|價)|價差|差價|\\b(?:total|amount|discount|extended|ext)\\b",
    // What is given back.
    "押金|保證金|訂金|\\bdeposit\\b",
    "單位$|日期|日$|期$|期限|生效|有效|說明|備註|備注|編號|代號|\\b(?:date|valid|effective|expiry|expires)\\b",
  ].join("|")
);

/** What services call theirs. */
const FEES = new Set([
  "費用", "收費", "收費標準", "工資", "月費", "年費", "月租", "日租", "租金", "fee", "charge", "hourlyrate", "dailyrate", "monthlyrate",
]);
const isFee = (title: string) => FEES.has(titleKey(title)) || /費$|fees?$/.test(titleKey(title));
/** Titles over numbers that are no prices at all. */
const OTHER_NUMBERS =
  /項次|序|編號|代號|代碼|料號|品號|貨號|條碼|數|庫存|存量|訂購量|重量|尺寸|容量|電話|日期|時間|^#$|code|number|barcode|\b(?:no|id|sku|ref|ean|upc|qty|quantity|stock|moq|weight|size|date|duration|hours|minutes)\b/;

/** What a list calls itself, which is the title of no column: "2026 年產品價格表". */
const DOCUMENT = /價格?表|目表|價單(?![價位])|一覽|\bprice\s?list\b|\bcatalog/;

/** "項目" and "Item" are also what lists call the numbers of their lines. */
const MAYBE_NUMBERS = new Set(["項目", "品項", "item"]);

/** With the words apart in "UnitPrice" and "unit_price". */
const titleText = (title: string) => normal(title.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " "));

function titleKey(title: string): string {
  const text = normal(title);
  const key = text.replace(/\(.*?\)|\[.*?\]|【.*?】/g, "").replace(/[\s*:_./-]/g, "");
  return key || text.replace(/[\s*:_./()[\]【】-]/g, "");
}

/** How well a title fits a column, 0 for best; null when it does not. */
function titleFit(column: ProductColumn, title: string): number | null {
  const text = titleText(title);
  if (DOCUMENT.test(text) || (column === "unitPrice" && NOT_THE_PRICE.test(text))) return null;
  const key = titleKey(title);
  const exact = TITLES[column].indexOf(key);
  if (exact >= 0) return exact;
  const part = column === "unitPrice" ? PRICE_PART.test(key) : column === "name" && NAME_PART.test(text) && !NOT_A_NAME.test(text);
  return part ? TITLES[column].length : null;
}

// Whether prices have tax in them already, which quotes then must not add again.
// Customs duty and the like are part of the price either way.
const TAX = "(?<![關物樂花料侈得口屋照])稅(?![務籍法捐率號局]|申報|單(?!價))";
const TAX_EN = "(?:tax|taxes|vat|gst)\\b(?!\\s*(?:(?:id|no|number|invoice|code)\\b|reg|[:#]|\\d{3}))";
const WITHOUT_TAX = new RegExp(
  [
    "未\\s*稅",
    `[不未](?:內|包)?\\s*含[^含]{0,12}${TAX}`,
    `${TAX}\\s*金?\\s*(?:另計|另加|外加|前|[再請需須]*\\s*[+加]\\s*\\d+\\s*%\\s*(?=$|[)\\]]))`,
    `(?:另加|外加|加計|另計|[+加]\\s*\\d+\\s*%)[^含]{0,6}${TAX}`,
    `(?:\\b(?:excl\\w*|exc|ex|before|without|w/o|net|plus|pre|no)\\b|\\+)[\\s.:-]*(?:of\\s+)?(?:\\d+\\s*%\\s*)?(?:sales\\s+)?${TAX_EN}`,
    `${TAX_EN}[\\s.:-]*(?:(?:is|are|at|of|\\(?\\d+\\s*%\\)?)\\s+)*(?:excl|exc\\b|extra|additional|separate|on top|payable|appli(?:es|cable)|not\\b)`,
    `${TAX_EN}[\\s.:-]*(?:\\(?\\d+\\s*%\\)?\\s*)?(?:will|shall|to|must)\\s+be\\s+(?:added|charged|applied)`,
    `(?:\\bnot|n['’]t)\\s+(?:yet\\s+)?incl[^;]*?${TAX_EN}`,
    `\\bnot\\s+(?:\\d+\\s*%\\s*)?(?:sales\\s+)?${TAX_EN}`,
    `\\bsubject\\s+to\\s+(?:\\d+\\s*%\\s*)?(?:\\w+\\s+)?${TAX_EN}`,
  ].join("|")
);
const WITH_TAX = new RegExp(
  [
    `含[^未不]{0,12}${TAX}`,
    `${TAX}\\s*(?:後|內?含|込)`,
    "已稅",
    `${TAX_EN}[\\s.:-]*(?:(?:is|are|already|at|of|\\(?\\d+\\s*%\\)?)\\s+)*(?:incl|paid)`,
    // "Prices include delivery but not VAT": what comes after a word like that is not included.
    `\\bincl\\w*\\b(?:(?!\\b(?:is|are|but|not|except|excl\\w*|plus|subject|before|without|net)\\b)[^;])*?${TAX_EN}`,
    `\\binc\\b[\\s.]*(?:\\d+\\s*%\\s*)?${TAX_EN}`,
    `\\b(?:with|after)[\\s-]+(?:\\d+\\s*%\\s*)?${TAX_EN}`,
    `\\bw/\\s*${TAX_EN}`,
  ].join("|")
);
// Who gives an invoice charges the tax: "單價(不含發票)", "發票另加 5%". Not "如不需發票請告知" or "無發票恕不受理".
const WITHOUT_INVOICE = new RegExp(
  [
    "(?:[不未](?:內|包)?\\s*(?:含|開立?)|不附|免開立?)\\s*(?:統一)?發票(?!者)",
    "無\\s*(?:統一)?發票\\s*(?=價|[)\\]]|$)",
    "發票[^含]{0,4}(?:另計|另加|外加|加收|加計|[+加]\\s*\\d)",
  ].join("|")
);
const WITH_INVOICE = /含\s*(?:統一)?發票/;
/** "Price (inc.)", "Gross price"; elsewhere these are a company and a weight. */
const WITH_TAX_TITLE = /\binc\b|\bincl\w*\W*$|\bgross\b/;
/** "如需含稅價請來電" says nothing about the prices that are there. */
const CONDITION = /如需|若需|需要|如要|若要|另議|另加|外加|加計|加收|請加|來電|洽詢|請洽|\bif\b(?!\s+not\b)|\brequest\b|\badd\b/;
const CONDITIONS = new RegExp(CONDITION.source, "g");
/** What is said beside each other in a clause: "以上價格含稅、運費另加", "incl. VAT - other sizes on request". */
const BESIDE = /、|\s[-–—]\s|(?<=[\p{Script=Han})])\s+(?=[\p{Script=Han}(])/u;

/** Its sentences and what commas part in them; the dot of "incl." ends none. */
const clausesOf = (text: string) =>
  normal(text).split(/[,。;\n]|(?<!\b(?:incl|excl|inc|exc|ex|approx|no|vs|min|max))[.!?]\s+/);

function taxInClause(clause: string): boolean | null {
  if (WITHOUT_TAX.test(clause)) return false;
  const conditions = clause.split(BESIDE).filter((part) => CONDITION.test(part));
  // A condition for something else, such as delivery, leaves the prices as they are.
  const forElse = (part: string) =>
    !/稅|發票|\b(?:tax|vat|gst|invoice)\b/.test(part) &&
    /\p{Script=Han}{2}|[a-z]{3}/u.test(part.replace(CONDITIONS, " "));
  return WITH_TAX.test(clause) && conditions.every(forElse) ? true : null;
}

const invoiceInClause = (clause: string): boolean | null =>
  WITHOUT_INVOICE.test(clause) ? false : WITH_INVOICE.test(clause) ? true : null;

/**
 * True: tax is in the prices, false: it comes on top, null: the texts do not
 * say. What they say about invoices counts where they do not mention the tax.
 */
function taxSaid(...said: string[]): boolean | null {
  const clauses = said.flatMap(clausesOf);
  const outright = clauses.map(taxInClause).filter((value) => value !== null);
  return theOnly(outright.length > 0 ? outright : clauses.map(invoiceInClause));
}

const PERCENT = "(?<![\\d.])(\\d{1,2}(?:\\.\\d{1,2})?)\\s*%";
/** "5% 營業稅", "含稅 5%", "VAT at 20%": a percentage of the tax, and not of a deposit, a discount or a service charge. */
const TAX_RATE = new RegExp(
  [
    `${PERCENT}\\s*(?:的|內含)?\\s*(?:營業|加值|增值|消費|銷售|貨物)*稅`,
    `稅(?:金|率|額|單?價|售價)?\\s*[:(]?\\s*${PERCENT}\\s*(?=$|[,;:)/、及與和並價單]|[內已]?含)`,
    `${PERCENT}\\s*(?:sales\\s+)?(?:tax|vat|gst)\\b`,
    `\\b(?:tax|vat|gst)\\s*(?:rate\\s*)?(?:(?:of|at|is)\\s+|[:(@=]\\s*)*${PERCENT}\\s*(?=$|[,;:)/]|incl|and\\b)`,
  ].join("|")
);

/** "含 5% 稅" → 5: how much tax is in the prices, in percent. */
const taxRateSaid = (text: string): number | null =>
  theOnly(
    clausesOf(text)
      .filter(taxInClause)
      .map((clause) => TAX_RATE.exec(clause)?.slice(1).find(Boolean))
      .map((rate) => (rate === undefined ? null : Number(rate)))
  );

/** A cell that is about the tax and nothing else: "含稅", "VAT excl.". */
const TAX_REMARK =
  /^(?:[應價格單售報已均皆內外含未不稅金營業加值另計後前運費及\d%\s()[\]:*※、+./-]|price\w*|tax|vat|gst|incl\w*|excl\w*|with|without|plus|before|after|of|no|net|inc|ex)+$/;
const ABOUT_TAX = new RegExp(`${TAX}|${TAX_EN}`);

/** What a line says about the tax in its price: "含稅" in any column, "內含" in one that is about tax. */
function taxRemark(cell: string, title = ""): boolean | null {
  if (cell.length > 40) return null;
  if (ABOUT_TAX.test(normal(title))) return taxSaid(`${cell}稅`) ?? taxSaid(`tax ${cell}`);
  return TAX_REMARK.test(normal(cell)) ? taxSaid(cell) : null;
}

const CURRENCY_WORDS: Record<string, string> = {
  新台幣: "TWD", 新臺幣: "TWD", 台幣: "TWD", 臺幣: "TWD", NTD: "TWD", NT$: "TWD", NT: "TWD",
  美金: "USD", 美元: "USD", US$: "USD", "US DOLLAR": "USD", "US DOLLARS": "USD",
  人民幣: "CNY", RMB: "CNY", "CN¥": "CNY",
  日幣: "JPY", 日圓: "JPY", 日元: "JPY", "JP¥": "JPY",
  港幣: "HKD", 港元: "HKD", HK$: "HKD",
  歐元: "EUR", 歐幣: "EUR", "€": "EUR", EURO: "EUR", EUROS: "EUR",
  英鎊: "GBP", "£": "GBP",
  韓元: "KRW", 韓幣: "KRW", 韓圜: "KRW", "₩": "KRW",
  新加坡幣: "SGD", 新幣: "SGD", 星幣: "SGD", S$: "SGD",
  馬幣: "MYR", 令吉: "MYR",
  泰銖: "THB", 泰幣: "THB", "฿": "THB",
  越南盾: "VND", 越盾: "VND", "₫": "VND",
  澳幣: "AUD", 澳元: "AUD", A$: "AUD", AU$: "AUD",
  加幣: "CAD", 加元: "CAD", C$: "CAD", CA$: "CAD",
  紐幣: "NZD", NZ$: "NZD",
  "₱": "PHP", "₹": "INR",
};

/** Codes that are looked for within a text; others, like CAD and ALL, are also words. */
const CODES_IN_TEXT = ["TWD", "USD", "EUR", "JPY", "CNY", "HKD", "GBP", "KRW", "SGD", "MYR", "THB", "VND", "AUD", "NZD", "CHF"];

const escaped = (text: string) => text.replace(/[$^*+?.()|[\]{}\\]/g, "\\$&");

const CURRENCY_MENTIONS = new RegExp(
  [...Object.keys(CURRENCY_WORDS), ...CODES_IN_TEXT]
    .sort((a, b) => b.length - a.length)
    .map((word) => `${/^[A-Z]/.test(word) ? "(?<![A-Z])" : ""}${escaped(word)}${/[A-Z]$/.test(word) ? "(?![A-Z])" : ""}`)
    .join("|"),
  "g"
);

const upper = (text: string) => normal(text).toUpperCase();

/** The currency that a text names, if it is one only: "單價(USD)", "US$12.50". */
const currencySaid = (text: string): string | null =>
  theOnly((upper(text).match(CURRENCY_MENTIONS) ?? []).map((word) => CURRENCY_WORDS[word] ?? word));

/** The same for a note beside the table, which may be about a bank account, an exchange rate or what else can be asked for. */
const currencyNoted = (text: string): string | null =>
  theOnly(
    clausesOf(text)
      .filter((clause) => /幣別|幣種|貨幣|單位|計|價|currency|price|quoted|\b(?:units?|amounts?)\b/.test(clause) || !/[\p{L}\d]/u.test(withoutCurrency(clause)))
      .filter((clause) => !CONDITION.test(clause) && !/匯率|exchange|=|另|進口|優惠|客戶|available|customers?/.test(clause))
      .map(currencySaid)
  );

const SCALES: Record<string, number> = { 千: 1000, 仟: 1000, 萬: 10_000, 百萬: 1_000_000, THOUSANDS: 1000, MILLIONS: 1_000_000, "'000": 1000 };
const LARGE_UNIT = "(百萬|[千仟萬])\\s*[元圓]";
/** A currency and what may stand around it; "NT$" can be read in two ways, so there is an end to it. */
const CURRENCY_PART = `(?:${CURRENCY_MENTIONS.source}|\\p{Sc}|[\\s:(為是]){0,8}`;
const IN_LARGE = `\\bIN\\s${CURRENCY_PART}(THOUSANDS|MILLIONS)\\b`;
/** "(千元)", "萬元/坪", "售價(萬)", "in thousands"; not the amounts of "滿萬元免運", "3 千元" or "千元以上". */
const SCALE_IN_TITLE = new RegExp(
  `(?<![\\d一二兩三四五六七八九十百滿達逾過足每近數上幾]\\s*)${LARGE_UNIT}\\s*(?=$|[()\\],;:/、])|\\(([千仟萬])\\)|('000)\\b|${IN_LARGE}`,
  "u"
);
/** Beside a table it has to be about the prices: "單位：新台幣千元", "以萬元計", "Prices in thousands", or say nothing else. */
const SCALE_IN_NOTE = new RegExp(
  [
    `單位${CURRENCY_PART}(?:${LARGE_UNIT}|(萬)\\s*$)`,
    `以${CURRENCY_PART}${LARGE_UNIT}\\s*(?:計|表示|為)`,
    `^${CURRENCY_PART}${LARGE_UNIT}[\\s)]*$`,
    `(?:^${CURRENCY_PART}|\\b(?:PRICES?|AMOUNTS?|FIGURES|UNITS?)\\b.{0,40})${IN_LARGE}`,
  ].join("|"),
  "u"
);

/** How many one of a price stands for: "單價(千元)" → 1000. "Price per thousand" is about the quantity. */
function scaleSaid(text: string, pattern: RegExp): number | null {
  const said = pattern.exec(upper(text).replace(/’/g, "'").replace(/\s+/g, " "))?.slice(1).find(Boolean);
  return said === undefined ? null : SCALES[said];
}

const scaleNoted = (text: string): number | null =>
  theOnly(clausesOf(text).map((clause) => scaleSaid(clause, SCALE_IN_NOTE)));

// --- Which column is what ------------------------------------------------------

/** What lists say where the price depends. */
const ON_REQUEST = new Set([
  "面議", "價格面議", "另議", "議價", "詢價", "請詢價", "洽詢", "請洽詢", "電洽", "來電洽詢", "另計", "另行報價", "視現場報價", "依現場報價",
  "ONREQUEST", "PRICEONREQUEST", "UPONREQUEST", "BYQUOTE", "ASK", "CALL", "POA", "TBD", "TBC",
]);

const onRequest = (cell: string) => ON_REQUEST.has(upper(cell).replace(/\s/g, ""));

const withoutCurrency = (cell: string) => upper(cell).replace(CURRENCY_MENTIONS, "").replace(/[\s\p{Sc}元圓]/gu, "");

/** A number with or without a currency: "1,200", "US$10", "350元"; not "M3" or "LED100". */
function isNumber(cell: string): boolean {
  const text = withoutCurrency(cell);
  const code = /^[A-Z]{3}(?=\d)/.exec(text)?.[0];
  return /^\d[\d.,]*$/.test(code && isSupportedCurrency(code) ? text.slice(3) : text);
}

const isPriceCell = (cell: string) => isNumber(cell) || onRequest(cell);

/** The cells of a column with something in them; "NT$ -" is as good as nothing. */
const columnOf = (rows: SheetRow[], index: number) =>
  texts(rows.slice(0, 200).map(({ cells }) => cells[index] ?? "")).filter((cell) => !/^[-–—]+$/.test(withoutCurrency(cell)));

const most = (cells: string[], test: (cell: string) => boolean, share = 0.8) =>
  cells.length > 0 && cells.filter(test).length >= share * cells.length;

/** The currency of the prices in a column, when most of them name the same one. */
function currencyOfCells(rows: SheetRow[], index: number): string | null {
  const said = columnOf(rows, index).filter(isNumber).map(currencySaid);
  const named = said.filter((currency) => currency !== null);
  return named.length * 2 >= said.length ? theOnly(named) : null;
}

const columnTax = (title: string): boolean | null => taxSaid(title) ?? (WITH_TAX_TITLE.test(normal(title)) ? true : null);

const PLAIN_PRICES = new Set(["價", "單價", "價格", "報價", "價錢", "price", "unitprice", "rate"]);

/** What kind of price a title names, leaving out tax and currency: "批發價", or "" for just the price. */
function priceKind(title: string): string {
  const plain = titleText(title)
    .replace(new RegExp(`${WITHOUT_TAX.source}|${WITH_TAX.source}`, "g"), " ")
    .replace(/\b(?:net|gross|incl?|excl?)\b/g, " ");
  const kind = normal(upper(plain).replace(CURRENCY_MENTIONS, " ")).replace(/[\s\p{P}\p{S}元圓]/gu, "");
  return PLAIN_PRICES.has(kind) ? "" : kind;
}

type Prices = { products: SheetRow[]; titles: string[]; currencies: (string | null)[]; currency: string };

/**
 * Which of the columns has the price that goes on a quote. The same price with
 * and without tax or in two currencies is one: without tax and in `currency`
 * goes first. Several are left when only the user can know.
 */
function priceColumns(candidates: number[], { products, titles, currencies, currency }: Prices): number[] {
  const filled = candidates.filter((index) => most(columnOf(products, index), (cell) => /\d/.test(cell) || onRequest(cell), 0.5));
  if (filled.length === 0) return candidates.slice(0, 1);
  if (new Set(filled.map((index) => priceKind(titles[index] ?? ""))).size > 1) return filled;
  const rank = (index: number) =>
    2 * [false, null, true].indexOf(columnTax(titles[index] ?? "")) + Number((currencies[index] ?? currency) !== currency);
  const best = Math.min(...filled.map(rank));
  return filled.filter((index) => rank(index) === best);
}

type Columns = {
  columns: ColumnMap;
  /** there are several prices, or numbers that may be some, and only the user can know which to quote */
  priceUnclear: boolean;
};

/** 1, 2, 3: the numbers of the lines. */
const countsUp = (cells: string[]) =>
  cells.length > 0 &&
  Number.parseInt(cells[0], 10) <= 1 &&
  cells.every((cell, index) => /^\d+[.、)]?$/.test(cell) && Number.parseInt(cell, 10) === Number.parseInt(cells[0], 10) + index);

/** What stands before a name rather than being one: "A-100", "1.2", "壹", "(三)". */
const CODE = /^[(（]?(?:[A-Z]{0,4}[-_. ]?\d[\d\-_./]*[A-Z]?|[一二三四五六七八九十壹貳參肆伍陸柒捌玖拾]+)[)）、.]?$/i;

/** What the columns of a table without titles hold, going by their cells. */
function guessByContent(products: SheetRow[], currencies: (string | null)[], currency: string): Columns {
  // A heading and titles in another language are above the first number.
  const several = products.filter(({ cells }) => texts(cells).length > 1);
  const lines = several.slice(Math.max(several.findIndex(({ cells }) => cells.some(isNumber)), 0));
  const rows = lines.length > 0 ? lines : products;
  const width = Math.max(0, ...rows.slice(0, 200).map(({ cells }) => cells.length));
  const all = Array.from({ length: width }, (_, index) => {
    const cells = columnOf(rows, index);
    return {
      index,
      filled: cells.length,
      numeric: most(cells, isPriceCell),
      signed: most(cells, (cell) => isNumber(cell) && !/^[\d.,\s]*$/.test(cell.normalize("NFKC")), 0.5),
      counts: countsUp(cells),
      short: cells.every((cell) => cell.length <= 4),
    };
  }).filter(({ filled }) => filled > 0);
  const columns = { ...NO_COLUMNS };
  const words = all.filter(({ numeric }) => !numeric);
  const name = words.find(({ index }) => !most(columnOf(rows, index), (cell) => CODE.test(cell))) ?? words[0];
  columns.name = name?.index ?? null;
  const rest = words.slice(words.indexOf(name) + 1);
  columns.unit = rest.find(({ short }) => short)?.index ?? null;
  columns.description = rest.find(({ index, short }) => index !== columns.unit && !short)?.index ?? null;
  // Prices have a currency or come after the name: numbers before it are of the line or a code.
  const numbers = all.filter(({ numeric }) => numeric);
  const signed = numbers.filter((column) => column.signed);
  const after = numbers.filter(({ index }) => index > (columns.name ?? -1));
  const candidates = signed.length > 0 ? signed : after.length > 0 ? after : numbers.filter(({ counts }) => !counts);
  const prices = priceColumns(candidates.map(({ index }) => index), { products: rows, titles: [], currencies, currency });
  if (prices.length === 1) columns.unitPrice = prices[0];
  return { columns, priceUnclear: prices.length > 1 };
}

/** Whether the numbers of two columns go along with each other, like a price and the one for members. */
function goAlong(products: SheetRow[], price: number, other: number): boolean {
  const number = (cell = "") => Number(plainDigits(withoutCurrency(cell)) ?? 0);
  const ratios = products
    .slice(0, 200)
    .map(({ cells }) => number(cells[other]) / number(cells[price]))
    .filter((ratio) => ratio > 0 && Number.isFinite(ratio))
    .sort((a, b) => a - b);
  const middle = ratios[Math.floor(ratios.length / 2)];
  const close = ratios.filter((ratio) => ratio >= middle / 2 && ratio <= middle * 2);
  return ratios.length * 2 >= columnOf(products, price).length && middle >= 0.25 && middle <= 4 && close.length >= 0.8 * ratios.length;
}

/** What the titles stand for; `currency` is preferred where there are prices in several. */
function matchTitles({ products, titles, currencies, currency }: Prices): Columns {
  const columns = { ...NO_COLUMNS };
  const numbered = titles.flatMap((title, index) =>
    MAYBE_NUMBERS.has(titleKey(title)) && most(columnOf(products, index), (cell) => /^\d+[.、)]?$/.test(cell)) ? [index] : []
  );
  const free = new Set(titles.keys());
  const priced = [...free].filter((index) => titleFit("unitPrice", titles[index]) !== null);
  const fees = [...free].filter((index) => FEES.has(titleKey(titles[index])));
  const prices = priceColumns(priced.length > 0 ? priced : fees, { products, titles, currencies, currency });
  for (const index of prices) free.delete(index);

  const take = (column: ProductColumn, exact: boolean) => {
    const candidates = [...free].flatMap((index) => {
      const fit = titleFit(column, titles[index]);
      if (fit === null || (exact && fit === TITLES[column].length)) return [];
      return column === "name" && numbered.includes(index) ? [] : [{ index, fit }];
    });
    const [best] = candidates.sort((a, b) => a.fit - b.fit || a.index - b.index);
    if (!best) return;
    columns[column] = best.index;
    free.delete(best.index);
  };
  for (const column of PRODUCT_COLUMNS) if (column !== "unitPrice") take(column, true);
  if (columns.name === null) take("name", false);

  if (columns.name === null) {
    const { description } = columns;
    const words = [...free].filter((index) => columnOf(products, index).length > 0 && !most(columnOf(products, index), isPriceCell));
    const titled = (index: number, pattern: RegExp) => pattern.test(titleText(titles[index]));
    const isKnown = (index: number) => PRODUCT_COLUMNS.some((column) => titleFit(column, titles[index]) !== null);
    const unknown = words.filter((index) => !isKnown(index) && !titled(index, OTHER_NUMBERS) && !titled(index, NOT_A_NAME));
    // "No. | Description | Price": what describes a product is its name. "Treatment | Description" has another before it.
    const describes = description !== null && titled(description, /說明|描述|內容|description|details/);
    columns.name =
      (numbered.length > 0 ? description : null) ??
      unknown.find((index) => !describes || index < description) ??
      (describes ? description : null) ??
      words.find((index) => titled(index, OTHER_NUMBERS)) ??
      description ??
      numbered[0] ??
      words[0] ??
      null;
    if (columns.name !== null) free.delete(columns.name);
    if (columns.name === description) {
      columns.description = null;
      take("description", true);
    }
  }

  const taken = Object.values(columns);
  const others = [...free].filter((index) => {
    const cells = columnOf(products, index);
    return !taken.includes(index) && !OTHER_NUMBERS.test(titleText(titles[index])) && !countsUp(cells) && most(cells, isNumber);
  });
  // Numbers whose title says nothing may be another price, or the rest of it when there is only a fee.
  const isAnother = (index: number) => {
    // "材料" is no second name when there are numbers below it.
    const known = PRODUCT_COLUMNS.some((column) => column !== "name" && titleFit(column, titles[index]) !== null);
    if (known || NOT_THE_PRICE.test(titleText(titles[index]))) return false;
    return priced.length === 0 || (!isFee(titles[index]) && goAlong(products, prices[0], index));
  };
  const priceUnclear = prices.length > 1 || others.some((index) => prices.length === 0 || isAnother(index));
  if (!priceUnclear) columns.unitPrice = prices[0] ?? null;
  return { columns, priceUnclear };
}

/** How many cells of a row are titles of different columns; `exact`: as TITLES has them. */
function titlesIn(cells: string[], exact = false): number {
  const isTitle = (cell: string, column: ProductColumn) => {
    if (DOCUMENT.test(titleText(cell))) return false;
    const fit = titleFit(column, cell);
    // So are fees, and a price that is not the one to quote.
    if (fit === null) return !exact && column === "unitPrice" && (PRICE_PART.test(titleKey(cell)) || FEES.has(titleKey(cell)));
    return !(exact && fit === TITLES[column].length);
  };
  const filled = texts(cells);
  return Math.min(
    filled.filter((cell) => PRODUCT_COLUMNS.some((column) => isTitle(cell, column))).length,
    PRODUCT_COLUMNS.filter((column) => filled.some((cell) => isTitle(cell, column))).length
  );
}

export type TableLayout = {
  /** the row of titles, or null when the table starts with products */
  titles: SheetRow | null;
  products: SheetRow[];
  /** by column: what its title, its cells or a note say prices in it are in */
  currencies: (string | null)[];
  /** by column: whether prices in it have tax in them, as far as its title or a note says */
  withTax: (boolean | null)[];
  /** by column: how much, in percent, where that is said as well */
  taxRates: (number | null)[];
  /** by column: how many one of a price stands for, 1000 with "單價(千元)" (see SheetRow.inFull) */
  scales: number[];
} & Columns;

/** How many columns there are to choose from. */
export function tableWidth({ titles, products }: Pick<TableLayout, "titles" | "products">): number {
  return Math.max(titles?.cells.length ?? 0, ...products.slice(0, 200).map(({ cells }) => cells.length), 0);
}

/** What the lines come to, at the end of a quote or at its head. */
const SUM = /總計|合計|小計|總價|總額|\btotal\b/;

const aboutPrice = (cell: string) =>
  taxSaid(cell) !== null || currencySaid(cell) !== null || /^\(?[百千仟萬]*[元圓](?=$|[)/])/.test(normal(cell));

/** By column, the title that is over it: the one above, or before that when it is over several. */
function titlesOver(first: string[], width: number): string[] {
  let last = "";
  return Array.from({ length: width }, (_, index) => (last = first[index]?.trim() || last));
}

/** Whether the titles go on in this row: "含稅 | 未稅" or "批發 | 零售" below a "單價" that is over both. */
function isSecondTitles(first: string[], { cells }: SheetRow): boolean {
  const over = titlesOver(first, cells.length);
  // A title that is over both rows is in each of them.
  const own = cells.flatMap((cell, index) => (cell.trim() && cell.trim() !== first[index]?.trim() ? [{ cell, over: over[index] }] : []));
  const ofPrice = (part: (typeof own)[number]) =>
    aboutPrice(part.cell) || (titleFit("unitPrice", part.over) !== null && own.filter(({ over }) => over === part.over).length > 1);
  return own.some(ofPrice) && own.every((part) => !isPriceCell(part.cell) && (ofPrice(part) || titlesIn([part.cell]) > 0));
}

function joinTitles(first: string[], second: string[]): string[] {
  const width = Math.max(first.length, second.length);
  return titlesOver(first, width).map((over, index) => {
    const above = first[index]?.trim() ?? "";
    const below = second[index]?.trim() ?? "";
    const goesOn = below !== "" && (aboutPrice(below) || titlesIn([below]) === 0);
    return [...new Set([above || (goesOn ? over : ""), below])].filter(Boolean).join(" ");
  });
}

/** Whether a row has only words where there are numbers below: "菜名 | 小份 | 大份". */
const isAboveNumbers = (cells: string[], below: SheetRow[]): boolean =>
  !cells.some(isPriceCell) && cells.some((cell, index) => cell.trim() !== "" && most(columnOf(below, index), isNumber));

/** Whether the words of a title are only in the heading of a list: "大發五金行 | 2026 年產品價格表". */
function isHeading({ cells }: SheetRow, below: SheetRow[]): boolean {
  if (titlesIn(cells, true) > 1) return false;
  const filled = texts(cells).length;
  for (const next of below.slice(0, 15)) {
    const more = texts(next.cells).length > filled;
    if (next.cells.some(isPriceCell)) {
      if (filled === 1) {
        const only = cells.findIndex((cell) => cell.trim() !== "");
        return more && !(titlesIn(cells, true) === 1 && most(columnOf(below, only), isPriceCell));
      }
      // The "price" is over words, and the prices are elsewhere.
      const ofPrice = cells.findIndex((cell) => titleFit("unitPrice", cell) !== null);
      return ofPrice >= 0 && titlesIn(cells, true) === 0 && most(columnOf(below, ofPrice), (cell) => !/\d/.test(cell) && !onRequest(cell));
    }
    // The titles are still to come.
    if (more && titlesIn(next.cells) > 0 && !isSecondTitles(cells, next)) return true;
  }
  return false;
}

/** Where the titles start again beside the first ones: lists printed in two columns. */
function tablesBeside(titles: string[]): { starts: number[]; width: number } {
  const keys = titles.map(titleKey);
  const first = keys.findIndex(Boolean);
  const starts = keys.flatMap((key, index) => (key && key === keys[first] ? [index] : []));
  const table = (start: number, end?: number) => keys.slice(start, end).join("|").replace(/\|+$/, "");
  const same = starts.every((start, n) => table(start, starts[n + 1]) === table(starts[0], starts[1]));
  if (starts.length < 2 || !same || texts(keys).length < 2 * starts.length) return { starts: [0], width: titles.length };
  return { starts, width: starts[1] - starts[0] };
}

/** "同上", "〃" */
const DITTO = /^(?:同上|〃|["”″]|'{2}|ditto)$/i;

/** With the cell above where one only stands for it. */
function withoutDittos(products: SheetRow[]): SheetRow[] {
  let above: string[] = [];
  return products.map((line) => {
    above = line.cells.map((cell, index) => (DITTO.test(cell.trim()) ? (above[index] ?? "") : cell));
    return { ...line, cells: above };
  });
}

/**
 * Finds the titles, which may come after a heading or two and go on in a
 * second row, and what they stand for. Prices are in `currency` unless the
 * table says otherwise.
 */
export function readLayout(rows: SheetRow[], currency: string): TableLayout {
  const top = rows.slice(0, 15).filter((row, index) => titlesIn(row.cells) > 0 && !isHeading(row, rows.slice(index + 1)));
  const found =
    top.find(({ cells }) => titlesIn(cells, true) >= 2) ??
    top.find(({ cells }) => titlesIn(cells) >= 2) ??
    top.find((row) => isAboveNumbers(row.cells, rows.slice(rows.indexOf(row) + 1))) ??
    top.find((row) => row === rows[0] && !row.cells.some(isPriceCell));
  const start = found ? rows.indexOf(found) : -1;
  const next = rows[start + 1];
  const second = found && next?.row === found.row + 1 && isSecondTitles(found.cells, next) ? next : null;
  const allTitles = found && second ? joinTitles(found.cells, second.cells) : found?.cells;
  const { starts, width } = tablesBeside(allTitles ?? []);
  const below = rows.slice(start + (second ? 2 : 1));
  const products = withoutDittos(
    starts.length === 1
      ? below
      : starts.flatMap((from) =>
          below
            .map((line) => ({
              ...line,
              cells: line.cells.slice(from, from + width),
              ...(line.inFull ? { inFull: line.inFull.map((index) => index - from) } : {}),
            }))
            .filter(({ cells }) => texts(cells).length > 0)
        )
  );
  const titles = found && allTitles ? { row: found.row, cells: allTitles.slice(starts[0], starts[0] + width) } : null;

  const size = tableWidth({ titles, products });
  const ofCells = Array.from({ length: size }, (_, index) => currencyOfCells(products, index));
  const ofTitles = Array.from({ length: size }, (_, index) => currencySaid(titles?.cells[index] ?? "") ?? ofCells[index]);
  const match = titles
    ? matchTitles({ products, titles: Array.from({ length: size }, (_, index) => titles.cells[index] ?? ""), currencies: ofTitles, currency })
    : guessByContent(products, ofCells, currency);

  // Notes are above the titles, below the last price or alone in their row.
  const { unitPrice } = match.columns;
  const lastPrice = products.findLastIndex(({ cells }) => unitPrice !== null && isNumber(cells[unitPrice] ?? ""));
  const notes = [
    ...rows.slice(0, Math.max(start, 0)),
    ...products.filter(({ cells }, index) => texts(cells).length === 1 || (lastPrice >= 0 && index > lastPrice)),
  ].flatMap(({ cells }) => {
    // "總計(含稅)" before a number is about that one, and not about the prices.
    const filled = texts(cells);
    return filled.filter((cell, index) => !filled.slice(index + 1).some(isNumber) && !SUM.test(normal(cell)));
  });
  const noted = {
    currency: theOnly(notes.map(currencyNoted)),
    tax: taxSaid(...notes),
    taxRate: theOnly(notes.map(taxRateSaid)),
    scale: theOnly(notes.map(scaleNoted)),
  };
  const byColumn = <T>(read: (title: string, index: number) => T) =>
    Array.from({ length: size }, (_, index) => read(titles?.cells[index] ?? "", index));
  return {
    titles,
    products,
    ...match,
    currencies: ofTitles.map((said) => said ?? noted.currency),
    withTax: byColumn((title) => columnTax(title) ?? noted.tax),
    taxRates: byColumn((title) => taxRateSaid(title) ?? (columnTax(title) === false ? null : noted.taxRate)),
    scales: byColumn((title) => scaleSaid(title, SCALE_IN_TITLE) ?? noted.scale ?? 1),
  };
}

// --- Cells -------------------------------------------------------------------

function currencySigns(currency: string): string[] {
  const words = Object.entries(CURRENCY_WORDS).flatMap(([word, code]) => (code === currency ? [word] : []));
  const signs = new Set(["$", "元", "圓", currency.toUpperCase(), ...words]);
  for (const locale of ["zh-TW", "en"]) {
    for (const currencyDisplay of ["symbol", "narrowSymbol"] as const) {
      const parts = new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay }).formatToParts(0);
      signs.add((parts.find(({ type }) => type === "currency")?.value ?? "").toUpperCase());
    }
  }
  signs.delete("");
  // "US$" before "$", which would leave "US" behind.
  return [...signs].sort((a, b) => b.length - a.length);
}

const signsOf = new Map<string, string[]>();

/** Without the currency before or after it. */
function withoutSigns(text: string, currency: string): string {
  let signs = signsOf.get(currency);
  if (!signs) signsOf.set(currency, (signs = currencySigns(currency)));
  const before = signs.find((sign) => text.startsWith(sign)) ?? "";
  const rest = text.slice(before.length).trim();
  const after = signs.find((sign) => rest.endsWith(sign)) ?? "";
  return rest.slice(0, rest.length - after.length).trim();
}

/** The digits of a price with a dot for the decimals, or null when it is not written like a number. */
function plainDigits(text: string): string | null {
  if (/^[1-9]\d{0,2}(?:,\d{2,3})*,\d{3}(?:\.\d*)?$/.test(text)) return text.replace(/,/g, "");
  if (/^[1-9]\d{0,2}(?:['’]\d{3})+(?:[.,]\d{1,2})?$/.test(text)) return text.replace(/['’]/g, "").replace(",", ".");
  if (/^[1-9]\d{0,2}(?:\.\d{3})+,\d{1,2}$/.test(text)) return text.replace(/\./g, "").replace(",", ".");
  if (/^[1-9]\d{0,2}(?:\.\d{3}){2,}$/.test(text)) return text.replace(/\./g, "");
  return /^\d+(?:\.\d*|,\d{0,2})?$/.test(text) ? text.replace(",", ".") : null;
}

/**
 * "NT$1,200", "1,200 元" or "１２００" → 1200, "面議" → null, or what is wrong
 * with it: "US$10" cannot be read in a list in TWD, nor can two prices at once.
 * `scale`: how many one stands for (see scaleSaid).
 */
export function readPrice(cell: string, currency: string, scale = 1): number | null | ImportProblem {
  if (onRequest(cell)) return null;
  // Programs put a space that does not break between thousands; any other one may be between two prices.
  const written = cell.replace(/(?<=\d)[\u00A0\u2009\u202F](?=\d{3})/g, "'");
  let text = withoutSigns(upper(written).trim(), currency);
  // Excel's accounting format shows nothing as a dash.
  if (/^[-–—]*$/.test(text)) return "missingPrice";
  const negative = /^\(.*\)$|^[-−]/.test(text);
  if (negative) text = withoutSigns(text.replace(/^[(−-]|\)$/g, "").trim(), currency);
  const digits = plainDigits(text);
  if (digits === null) return "unreadablePrice";
  // 1.005 thousands are 1005, which binary numbers fall just short of.
  const value = Number((Number(digits) * scale).toPrecision(15));
  if (negative && value !== 0) return "negativePrice";
  if (value > MAX_UNIT_PRICE) return "priceTooLarge";
  // "1.200" may stand for twelve hundred, so its zeros count where prices do not have three decimals.
  if (scale === 1 && /^\d{1,3}\.\d{3}$/.test(digits) && currencyFractionDigits(currency) < 3) return "priceDecimals";
  return hasAtMostDecimals(value, 2) ? value : "priceDecimals";
}

const YES = new Set([
  "應稅", "應", "課稅", "是", "有", "要", "y", "yes", "true", "1", "v", "✓", "✔", "o", "○", "taxable",
  "含稅", "內含", "未稅", "外加", "稅內含", "稅外加", "應稅內含", "應稅外加",
]);
const NO = new Set(["免稅", "免", "零稅率", "不課稅", "否", "不", "無", "n", "no", "false", "0", "x", "✗", "✕", "×", "exempt"]);

/** Undefined when it says neither; an empty cell is taxable, like a new line of a quote. */
export function parseTaxable(cell: string): boolean | undefined {
  const text = normal(cell).trim();
  if (text === "" || YES.has(text)) return true;
  if (NO.has(text)) return false;
  const rate = /^[應稅營業內外含加計\s()]*(\d+(?:\.\d+)?)\s*%[應稅營業內外含加計\s()]*$/.exec(text);
  return rate ? Number(rate[1]) > 0 : undefined;
}

/** Null when empty, undefined when there is no such currency. */
export function parseCurrency(cell: string): string | null | undefined {
  const text = upper(cell).trim();
  if (text === "") return null;
  const code = Object.hasOwn(CURRENCY_WORDS, text) ? CURRENCY_WORDS[text] : text;
  return isSupportedCurrency(code) ? code : undefined;
}

// Exports put an apostrophe before text that a spreadsheet would calculate, or
// write ="0123" for it to stay text.
const plainText = (cell: string) => cell.trim().replace(/^'(?=[=+\-@])/, "").replace(/^="([^"]*)"$/, "$1");

// --- Products ----------------------------------------------------------------

/** Why a line is left out; the names are messages of `Products.import.problems`. */
export type ImportProblem =
  | "missingName"
  | "nameTooLong"
  | "descriptionTooLong"
  | "unitTooLong"
  | "missingPrice"
  | "unreadablePrice"
  | "negativePrice"
  | "priceTooLarge"
  | "priceDecimals"
  | "unknownCurrency"
  | "unreadableTaxable"
  | "duplicate"
  | "ambiguous";

export type ImportProblemRow = {
  row: number;
  name: string;
  problem: ImportProblem;
  /** the cell it is about, or the row that says the same */
  value?: string;
};

export type ReadProducts = {
  rows: ProductImportRow[];
  problems: ImportProblemRow[];
  /** the table says of some prices, or of all, that they have tax in them */
  saysWithTax: boolean;
  /** how many one of the prices stands for: 1000 where they are written in thousands */
  scale: number;
};

/** What makes two lines the same product; the database has the same rule. */
const identity = (row: ProductImportRow) =>
  [row.name, row.description ?? "", row.currency].map((part) => part.toLowerCase()).join("\u0000");

export type PriceReading = {
  /** of the prices where a line does not say it itself */
  currency: string;
  /** what comes out of prices with tax in them */
  taxRateBp: number;
  /** whether they have, where a line does not say that it is without; undefined: as the lines and the list say */
  withTax?: boolean;
  /** whether to multiply prices that are in thousands or the like */
  multiply?: boolean;
};

/** The products in a table, at prices before tax. */
export function readProducts(
  { titles, products, ...layout }: TableLayout,
  columns: ColumnMap,
  { currency, taxRateBp, withTax, multiply = true }: PriceReading
): ReadProducts {
  const rows: ProductImportRow[] = [];
  const problems: ImportProblemRow[] = [];
  const seen = new Map<string, number>();
  const listWithTax = columns.unitPrice !== null && layout.withTax[columns.unitPrice] === true;
  // "1,200" without quotes is two cells in a CSV: the row is longer than its titles, or has a number where others have words.
  const beside = (columns.unitPrice ?? 0) + 1;
  const besideTitle = normal(titles?.cells[beside] ?? "");
  const numbersBeside =
    besideTitle !== "" && !/備註|備注|說明|單位|note|remark|unit/.test(besideTitle) && most(columnOf(products, beside), isNumber, 0.6);
  let saysWithTax = listWithTax;
  let scale = 1;

  for (const { row, cells, commas, inFull } of products) {
    const cell = (column: ProductColumn): string | undefined => {
      const index = columns[column];
      return index === null ? undefined : plainText(cells[index] ?? "");
    };
    const name = (cell("name") ?? "").replace(/\s+/g, " ");
    const fail = (problem: ImportProblem, value?: string) =>
      void problems.push({ row, name, problem, ...(value === undefined ? {} : { value }) });

    if (!name) {
      // Lines with nothing in any of the columns are only spacing.
      if (PRODUCT_COLUMNS.some((column) => cell(column))) fail("missingName");
      continue;
    }
    if (name.length > MAX_PRODUCT_NAME_LENGTH) {
      fail("nameTooLong");
      continue;
    }
    const product: ProductImportRow = { row, name, currency };

    const currencyCell = cell("currency");
    if (currencyCell !== undefined) {
      const code = parseCurrency(currencyCell);
      if (code === undefined) {
        fail("unknownCurrency", currencyCell);
        continue;
      }
      product.currency = code ?? currency;
    }

    const priceCell = cell("unitPrice");
    if (priceCell !== undefined && columns.unitPrice !== null) {
      const longer = titles !== null && cells.length > titles.cells.length;
      const rest = commas && (longer || !numbersBeside) ? (cells[beside] ?? "") : "";
      if (/(?<!\d)\d{1,3}$/.test(priceCell) && /^\d{3}(?![\d\p{L}])/u.test(rest)) {
        fail("unreadablePrice", `${priceCell},${rest}`);
        continue;
      }
      const standsFor = inFull?.includes(columns.unitPrice) ? 1 : layout.scales[columns.unitPrice];
      scale = Math.max(scale, standsFor);
      const price = readPrice(priceCell, product.currency, multiply ? standsFor : 1);
      if (typeof price === "string") {
        // Without a price are also the headings of a list's parts.
        fail(price, price === "missingPrice" ? undefined : priceCell);
        continue;
      }
      product.unitPrice = price;
    }

    const description = cell("description");
    if (description !== undefined) product.description = description;
    if ((description?.length ?? 0) > MAX_PRODUCT_TEXT_LENGTH) {
      fail("descriptionTooLong");
      continue;
    }

    const unit = cell("unit")?.replace(/\s+/g, " ");
    if (unit !== undefined) product.unit = unit;
    if ((unit?.length ?? 0) > MAX_UNIT_LENGTH) {
      fail("unitTooLong", unit);
      continue;
    }

    const taxableCell = cell("isTaxable");
    if (taxableCell !== undefined) {
      product.isTaxable = parseTaxable(taxableCell);
      if (product.isTaxable === undefined) {
        fail("unreadableTaxable", taxableCell);
        continue;
      }
    }

    const remarks = cells.map((text, index) =>
      index === columns.name || index === columns.unitPrice ? null : taxRemark(text, titles?.cells[index])
    );
    const remark = theOnly(remarks);
    saysWithTax ||= remark ?? listWithTax;
    const included = withTax === undefined ? (remark ?? listWithTax) : withTax && remark !== false;
    if (included && taxRateBp > 0 && product.isTaxable !== false && product.unitPrice) {
      product.unitPrice = fromCents(withoutTax(toCents(product.unitPrice), taxRateBp));
      // It was about the price in the table, not about the one that goes on a quote.
      if (product.description && taxRemark(product.description)) product.description = "";
    }

    const key = identity(product);
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      fail("duplicate", String(earlier));
      continue;
    }
    seen.set(key, row);
    rows.push(product);
  }
  return { rows, problems, saysWithTax, scale };
}
