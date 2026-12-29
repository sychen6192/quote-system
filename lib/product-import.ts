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
    "產地", "材質", "origin", "material", "附註", "附注", "remarks", "remark",
  ],
  currency: ["幣別", "幣種", "貨幣", "currency"],
  isTaxable: ["應稅", "課稅", "是否應稅", "是否課稅", "課稅別", "稅別", "taxable", "tax"],
};

// Longer titles: "2026 建議售價", "經銷價", "產品中文名稱".
const NAME_PART = /品名|名稱|產品|商品|貨品|品項|項目|product|item/;
const NOT_A_NAME =
  /編號|代號|代碼|料號|品號|貨號|分類|類別|類型|價|成本|數量|code|number|no\b|id\b|sku|category|^(?:(?:product|item) )?type|price|\b(?:cost|qty|quantity|per)\b/;
const PRICE_PART = /單價|售價|定價|價格|價$|price|^rate(?:per|hr|hour|day|week|month|night)/;
const NOT_THE_PRICE = new RegExp(
  [
    // What it costs to buy.
    "成本|進價|進貨|採購|買價|買入|購入|收購|供應商|外包|發包|底價|purchase|\\b(?:cost|buy|buying|supplier|vendor|procurement)\\b",
    // Not "原廠價" or "預購價", which are what customers pay.
    "(?:^|[^\\p{Script=Han}]|工)廠價(?!直)|出廠|廠商(?:報|單|售)?價|(?:^|[^\\p{Script=Han}]|進)購價|拿貨|批貨|叫貨|進口價|到岸|同行",
    "\\b(?:factory|landed|paid\\s+price|price\\s+paid)\\b",
    "毛利|利潤|\\b(?:margin|(?<!non-?)profit|mark-?up)\\b",
    // What it used to cost.
    "舊|原價|原(?:售|單|定)價|上次|前次|去年|(?:調整|調漲|調降|調價|漲價|變更)前|\\b(?:old|previous|prev|last|former|was|compare)\\b",
    "最低|最高|平均|\\b(?:average|avg|lowest|highest|minimum|min|maximum|max)\\b\\W*(?:\\w+\\s+)?price",
    // What several come to, or what comes off.
    "小計|合計|總價|總計|複價|金額|折扣(?!後|價)|價差|差價|\\b(?:total|amount|discount|extended|ext)\\b",
    // What is given back.
    "押金|保證金|訂金|\\bdeposit\\b",
    "單位$|日期|日$|期$|期限|生效|有效|說明|備註|備注|編號|代號|\\b(?:date|valid|effective|expiry|expires)\\b",
  ].join("|"),
  "u"
);
/** What an exporter asks for and an importer pays: the price only where there is no other. */
const TRADE_TERMS = /\b(?:fob|cif|exw|ex[- ]?works|import)\b/;

/** What services call theirs. */
const FEES = new Set([
  "費用", "收費", "收費標準", "工資", "月費", "年費", "月租", "日租", "租金", "fee", "charge", "hourlyrate", "dailyrate", "monthlyrate",
]);
const isFee = (title: string) => FEES.has(titleKey(title)) || /費$|fees?$/.test(titleKey(title));
/** Titles over numbers that are no prices at all. */
const OTHER_NUMBERS =
  /項次|序|編號|代號|代碼|料號|品號|貨號|條碼|數|庫存|存量|訂購量|重量|尺寸|容量|電話|日期|時間|^#$|code|number|barcode|\b(?:no|id|sku|ref|ean|upc|qty|quantity|stock|moq|weight|size|date|duration|hours|minutes)\b/;
/** And what numbers beside a price measure or count. */
const MEASURE = new RegExp(
  [
    "名額|座位|年份|^年度$|分鐘|小時|每[箱盒包組打]|裝箱|包裝|入$|長度|寬度|高度|深度|厚度|直徑|口徑|面積|體積|樓|熱量|大卡|紅利|保固|交期|現貨|在庫|公[斤克升分尺]|毫[升米]|率$|(?<!大)量$|評[分價]|排名",
    "電[壓流]|馬力|轉速|壓力|溫度|[房桌圖件批色]號|^(?:長|寬|高|深|厚|天|日|年|月|週|時|分|頁|瓦|坪|席|堂|節|次)$",
    "\\b(?:days?|nights?|weeks?|months?|years?|mins?|hrs?|vintage|seats?|users?|people|persons?|pax|places|pages?|ctn|pcs|pieces?)\\b",
    "\\b(?:length|width|height|depth|thickness|diameter|area|watts?|volts?|voltage|amps?|power|rpm|hp|speed|k?cal|calories|points?|rating|reviews|rank|warranty|lead\\s?time|capacity|volume)\\b",
    "\\b(?:kgs?|lbs?|oz|ml|cc|cm|mm|[gmt]b|[gmwvl]|eu|uk|us)\\b",
  ].join("|")
);
/** "60分鐘", "6入", "100 pcs", "Qty 10+": with a number it is what the price below is for. */
const AMOUNT = /^(?:(?:qty|quantity|moq|數量)\.?\s*)?\d[\d,.]*(?:\s*[-~–+]\s*\d*)?\s*\p{L}{0,8}\.?$/u;
const CODES = /編號|代號|代碼|料號|品號|貨號|條碼|code|\b(?:no|sku|ref|ean|upc)\b/;

/** What a list calls itself, which is the title of no column: "2026 年產品價格表". */
const DOCUMENT = /價格?表|目表|價單(?![價位])|一覽|\bprice\s?list\b|\bcatalog(?!(?:ue)?\s+(?:price|rate))/;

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
  if (DOCUMENT.test(text) || (column === "unitPrice" && (NOT_THE_PRICE.test(text) || TRADE_TERMS.test(text)))) return null;
  const key = titleKey(title);
  const exact = TITLES[column].indexOf(key);
  if (exact >= 0) return exact;
  const part = column === "unitPrice" ? PRICE_PART.test(key) : column === "name" && NAME_PART.test(text) && !NOT_A_NAME.test(text);
  return part ? TITLES[column].length : null;
}

// Whether prices have tax in them already, which quotes then must not add again.
// Customs duty and the like are part of the price either way.
const TAX_ZH = "(?<![關物樂花料侈得口屋照])稅(?![務籍法捐率號局]|申報|單(?!價))";
const TAX_EN = "(?:tax|taxes|vat|gst)\\b(?!\\s*(?:(?:id|no|number|invoice|code)\\b|reg|[:#]\\s*\\w{0,3}\\s?\\d|\\d{3}))";
const TAX = `(?:${TAX_ZH}|${TAX_EN})`;
const HAN = "\\p{Script=Han}";
/** What follows a tax that comes on top: "營業稅 5% 另計", "稅金由買方負擔". "含稅外加運費" adds something else. */
const ON_TOP = [
  `(?:另外?(?:計算?|[加付收繳算徵])|外加|加[收計徵]|再加|[不未]\\s*(?:計|[內包]?[含括]))(?!(?!營業稅|稅)${HAN})`,
  "[不未]\\s*包?[含括]?在內|另行\\s*[計加收支付繳]|自[付理負]|由(?!本|我|敝|賣|乙|廠)[^,。;、]{1,6}(?:負擔|支付|承擔|自付|繳)",
].join("|");
/** What follows one that is in the price: "稅內含", "稅金已含". In "未稅 含運費" that is something else. */
const INCLUDED = `\\s*金?\\s*[均皆都已]*\\s*(?:後|內?含(?!(?!在)${HAN})|込|(?<=已)(?:加計|計入))`;
/** "5%" or "(5%)", if anything */
const RATE = "\\s*(?:[(:]?\\s*\\d+(?:\\.\\d+)?\\s*%\\s*\\)?)?\\s*";
const WITHOUT_TAX = new RegExp(
  [
    "未\\s*稅",
    `[不未](?:內|包)?\\s*[含括][^含括已]{0,12}${TAX}(?!${INCLUDED})`,
    `${TAX}\\s*[金額款率費]?\\s*[為是採]?${RATE}[需須請應則均皆都要將會為是再]*\\s*(?:${ON_TOP})`,
    `${TAX}\\s*金?\\s*(?:前|[再請需須]*\\s*[+加]\\s*\\d+\\s*%\\s*(?=$|[)\\]]))`,
    `(?<!已)(?:另加|外加|加計|另計|[+加]\\s*\\d+\\s*%)${RATE}[^\\s含括、/-]{0,4}${TAX}(?!${INCLUDED})`,
    `(?:\\b(?:excl\\w*|exc|ex|before|prior\\s+to|without|w/o|net|plus|pre|no)\\b|\\+)[\\s.:-]*(?:of\\s+)?(?:\\d+\\s*%\\s*)?(?:sales\\s+)?${TAX_EN}`,
    `${TAX_EN}[\\s.:-]*(?:(?:is|are|at|of|be|will|to|being|charged|billed|invoiced|added|calculated|\\(?\\d+\\s*%\\)?)\\s+)*(?:excl(?!uding)|exc\\b|extra|additional|separate|on top|payable|appli(?:es|cable)|not\\b)`,
    `${TAX_EN}[\\s.:-]*(?:\\(?\\d+\\s*%\\)?\\s*)?(?:will|shall|to|must)\\s+be\\s+(?:added|charged|applied)`,
    `(?:\\bnot|n['’]t)\\s+(?:yet\\s+)?incl(?:(?!\\bincl|\\s[-/|]\\s)[^;])*?${TAX_EN}`,
    `\\bnot\\s+(?:\\d+\\s*%\\s*)?(?:sales\\s+)?${TAX_EN}`,
    `\\bsubject\\s+to\\s+(?:\\d+\\s*%\\s*)?(?:\\w+\\s+)?${TAX_EN}`,
  ].join("|"),
  "u"
);
const WITH_TAX = new RegExp(
  [
    // "含安裝、運費及營業稅", but "含安裝 營業稅 5%" are two things.
    `[含括]\\s*(?:(?![未不]|(?<=[${HAN})])\\s+(?=[${HAN}(])).){0,20}?${TAX}`,
    `${TAX}${INCLUDED}`,
    `已(?:稅|(?:加計?|計入)${RATE}[^\\s含括、/-]{0,4}${TAX})`,
    `${TAX_EN}[\\s.:-]*(?:(?:is|are|already|at|of|\\(?\\d+\\s*%\\)?)\\s+)*(?:incl|paid)`,
    // "Prices include delivery but not VAT": what comes after a word like that is not included.
    `\\bincl\\w*\\b(?:(?!\\b(?:is|are|but|not|except|excl\\w*|plus|subject|before|without|net)\\b)[^;])*?${TAX_EN}`,
    `\\binc\\b[\\s.]*(?:\\d+\\s*%\\s*)?${TAX_EN}`,
    `\\b(?:with|after)[\\s-]+(?:\\d+\\s*%\\s*)?${TAX_EN}`,
    `\\bw/\\s*${TAX_EN}`,
  ].join("|"),
  "u"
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
const CONDITION = /如需|若需|需要|如要|若要|另議|另加|外加|(?<!已)加計|加收|請加|來電|洽詢|請洽|\bif\b(?!\s+not\b)|\brequest\b|\badd\b/;
const CONDITIONS = new RegExp(CONDITION.source, "g");
/** What is said beside each other in a clause: "以上價格含稅、運費另加", "含稅外加運費", "incl. VAT - other sizes on request". */
const BESIDE = /、|\s[-–—]\s|\s*[/|]\s*|(?<=[\p{Script=Han})%a-z])\s+(?=[\p{Script=Han}(])|(?<=稅)(?=(?:外加|另加|加收)\p{Script=Han})/u;

/** "Prices include parts, labour & VAT": the commas in it part no clauses. */
const INCLUDED_LIST = new RegExp(
  `\\bincl\\w*\\b(?:(?!\\b(?:is|are|but|not|except|excl\\w*|plus|without|no)\\b)[^.;\\n]){1,80}?(?:\\band\\b|&)\\s*(?:\\d+\\s*%\\s*)?(?:sales\\s+)?${TAX_EN}(?=\\s*(?:$|[.;)\\n]))`,
  "g"
);

/** Its sentences and what commas part in them; the dot of "incl." ends none. */
const clausesOf = (text: string) =>
  normal(text)
    .replace(INCLUDED_LIST, (list) => list.replace(/,/g, "、"))
    .split(/[,。;\n]|(?<!\b(?:incl|excl|inc|exc|ex|approx|no|vs|min|max))[.!?]\s+/);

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
    `(?<![金款收費折扣]\\s*)${PERCENT}\\s*(?:的|內含)?\\s*(?:營業|加值|增值|消費|銷售|貨物)*稅`,
    `稅(?:金|率|額)?[:(]?${PERCENT}(?=\\s+(?!服務|手續|訂|折|現金))`,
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
const ABOUT_TAX = new RegExp(TAX, "u");
const PARTS = new RegExp(`([,，。;；\\n]|${BESIDE.source})`, "u");
const isTaxRemark = (part: string) => TAX_REMARK.test(normal(part).trim()) && taxSaid(part) !== null;

/** How lines are ticked, or not, in a column that asks something. */
const TICKED = ["是", "有", "要", "y", "yes", "true", "1", "v", "✓", "✔", "√", "☑", "✅", "o", "○", "●"];
const NOT_TICKED = ["否", "不", "無", "n", "no", "false", "0", "x", "✗", "✕", "✖", "×", "❌"];

/** What a tick below this title says: true below "是否含稅", false below "未稅", null where the title does not ask for the tax. */
const taxAsked = (title: string): boolean | null =>
  theOnly(normal(title).replace("含不含", "含").split(/[/|]/).map((part) => taxSaid(part)));

/** What a line says about the tax in its price: "含稅" in any column, "內含" in one about tax, and a tick where that is `asked`. */
function taxRemark(cell: string, title = "", asked: boolean | null = null): boolean | null {
  if (cell.length > 40) return null;
  const text = normal(cell).trim();
  if (!ABOUT_TAX.test(normal(title))) return text.split(PARTS).some(isTaxRemark) ? taxSaid(text) : null;
  const said = taxSaid(`${text}稅`) ?? taxSaid(`tax ${text.replace(/^inc\b/, "incl").replace(/^ex\b/, "excl")}`);
  if (said !== null || asked === null) return said;
  return TICKED.includes(text) ? asked : NOT_TICKED.includes(text) ? !asked : null;
}

/** "含稅，現貨" → "現貨": what a line says about the tax is about the price in the table, not about the one that goes on a quote. */
function withoutTaxRemark(text: string): string {
  // The parts have what is between them at the odd places.
  const parts = text.split(PARTS);
  const kept = [...parts.keys()].filter((index) => index % 2 === 0 && !isTaxRemark(parts[index]));
  return kept.map((index, n) => (n > 0 ? parts[index - 1] : "") + parts[index]).join("").trim();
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

const SCALES: Record<string, number> = {
  千: 1000, 仟: 1000, 萬: 10_000, 百萬: 1_000_000, THOUSAND: 1000, MILLION: 1_000_000, "000": 1000, "1000": 1000, K: 1000,
};
const CURRENCY = `(?:${CURRENCY_MENTIONS.source}|\\p{Sc})`;
/** "千元", "萬美金"; not the amounts of "滿萬元免運", "3 千元" or "千元以上". */
const LARGE_UNIT = `(?<![\\d一二兩三四五六七八九十百滿達逾過足每近數上幾]\\s*)(百萬|[千仟萬])\\s*(?:[元圓]|${CURRENCY_MENTIONS.source})(?!\\s*(?:以[上下內]|內|免|送|折|有|享|可|即))`;
/** "in thousands", "NT$ thousand", "NTD'000", "thousands of NTD"; not "10 thousand" or "per thousand". */
const LARGE_UNIT_EN = [
  `\\bIN\\s(?:${CURRENCY}|[\\s:(]){0,8}(THOUSAND|MILLION)S?\\b`,
  `${CURRENCY}\\s*\\(?\\s*'?(THOUSAND|MILLION|000)S?\\b`,
  `(?<!(?:\\d|\\bPER)\\s*)(?:\\b(THOUSAND|MILLION)S?\\s(?:OF\\s)?(?:NEW\\s)?|'(000)\\s*)${CURRENCY}`,
].join("|");
/** What may stand around a currency; "NT$" can be read in two ways, so there is an end to it. */
const CURRENCY_PART = `(?:${CURRENCY}|[\\s:(為是]){0,8}`;
const SCALE_IN_TITLE = new RegExp(
  [
    LARGE_UNIT,
    LARGE_UNIT_EN,
    // "售價(萬)", "Price ('000)", "(K NTD)", "(1,000 NTD)"
    `[(\\[【]${CURRENCY_PART}([千仟萬])\\s*[)\\]】/]`,
    "'(000)\\b",
    `[(\\[【]\\s*(?:IN\\s)?(1000|K)\\s*${CURRENCY}|${CURRENCY}\\s*(K)\\b`,
  ].join("|"),
  "u"
);
/** Beside a table it has to be about the prices: "單位：新台幣千元", "以萬元計", "Prices in thousands", or say nothing else. */
const SCALE_IN_NOTE = new RegExp(
  [
    `(?<!訂購|起訂|最低|最小|出貨|包裝|滿)單位[^千仟萬元圓\\d]{0,12}(?:${LARGE_UNIT}|(萬)\\s*(?:$|[)/]))`,
    `以${CURRENCY_PART}${LARGE_UNIT}\\s*(?:計|表示|為)`,
    `^${CURRENCY_PART}${LARGE_UNIT}[\\s)]*$`,
    `(?:^(?:IN\\s)?${CURRENCY_PART}|\\b(?:PRICES?|AMOUNTS?|FIGURES|UNITS?|CURRENCY)\\b.{0,40}?)(?:${LARGE_UNIT_EN})`,
  ].join("|"),
  "u"
);

/** How many one of a price stands for: "單價(千元)" → 1000. "Price per thousand" is about the quantity. */
function scaleSaid(text: string, pattern: RegExp): number | null {
  const said = pattern.exec(upper(text).replace(/’/g, "'").replace(/\b1,000\b/g, "1000").replace(/\s+/g, " "))?.slice(1).find(Boolean);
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
    .replace(new RegExp(`${WITHOUT_TAX.source}|${WITH_TAX.source}`, "gu"), " ")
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

const RATE_OF_SUM = "(?:\\d+(?:\\.\\d+)?%)?";
const TAX_OF_SUM = `${RATE_OF_SUM}(?:sales)?(?:tax(?:es)?|vat|gst)`;
/** What a quote comes to and how it is paid, without spaces and brackets: "合計", "營業稅5%", "Total incl. VAT", "訂金30%". */
const ADDED_UP = new RegExp(
  [
    "(?:合計|總計|小計|共計|總價|總額|總金額|總和)(?:金額|未稅|含稅|[零一二三四五六七八九十百千萬壹貳參肆伍陸柒捌玖拾佰仟億]+[整正]?)*$",
    `^${RATE_OF_SUM}(?:加值|增值|營業|消費|銷售)*稅(?:金|額|率|款)?${RATE_OF_SUM}(?:外加|另計|內含)?$`,
    "(?:應付|應收|實付|實收)(?:總|淨)?(?:金額|款項?|餘額)$",
    "^(?:專案|本案|全案|特別|最終)?(?:優惠|折扣|折讓|議價|成交)後?(?:總?價格?|金額)?$",
    `^(?:第?[一二三四五六\\d]+期款?|(?:簽約|期中|驗收)款|[訂定]金|頭期?款|尾款|餘款|保留款)${RATE_OF_SUM}$`,
    "sub-?totals?$",
    `^(?:grand|net|gross|order|quote|quotation|invoice|project|overall|final|estimated)*totals?(?:amount|price|cost|sum|net|gross|due|payable|topay)*(?:(?:incl?|excl?|ex|including|excluding|inclusiveof|exclusiveof|before|after|with|without|plus)\\.?${TAX_OF_SUM}|${TAX_OF_SUM}(?:incl?|excl?|ex|included|excluded)\\.?)?$`,
    "^(?:amount|balance)(?:due|payable|topay|outstanding)$",
    `^(?:plus)?${TAX_OF_SUM}(?:@|at)?${RATE_OF_SUM}$`,
    `^(?:\\d+%deposit|deposit\\d+%|discount${RATE_OF_SUM})$`,
  ].join("|"),
  "i"
);
const isAddedUp = (cell: string) => {
  // "VAT (20%)", but not what else is in brackets
  const text = cell.slice(0, 100).normalize("NFKC").replace(/\((?!\d[\d.]*\s*%\)).*?\)|[():]/g, "");
  return ADDED_UP.test(withoutCurrency(text).replace(/\.$/, ""));
};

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
/** 1, "1-2", "三": what some lists have below "項目". */
const LINE_NUMBER = /^[(（]?(?:\d+(?:[-.]\d+)*|[一二三四五六七八九十壹貳參肆伍陸柒捌玖拾]+)[)）、.]?$/;
/** What only tells more about a product: "110V 1200W", "10x20", "白色". */
const DETAIL = /^(?:(?:[Øφ]?\d[\d.,/x×*~-]*\s*(?:[a-z%°'"″′²³]{0,4}|公[分尺斤克升]|毫[米升]|[吋寸尺呎瓦安伏克])\s*)+|\p{Script=Han}{0,3}色)$/iu;
/** "個", "pcs", "m2": the sizes "A4" and "M3" are none. */
const UNIT = /^(?:\p{Script=Han}{1,3}|[a-z]{1,4}\.?|[a-z]{0,2}m[23²³]|[㎡㎥])$/u;

/**
 * Where lines have the same name, what tells them apart goes with it as the
 * description: the size in "A4 | 影印紙 | 85", or else a code.
 */
function tellsApart(products: SheetRow[], name: number | null, candidates: number[]): number | null {
  if (name === null) return null;
  const cell = (line: SheetRow, index: number) => (line.cells[index] ?? "").trim().toLowerCase();
  const named = products.filter((line) => cell(line, name) !== "" && texts(line.cells).length > 1);
  const different = (...columns: number[]) => new Set(named.map((line) => columns.map((index) => cell(line, index)).join("\u0000"))).size;
  const names = different(name);
  if (names === named.length) return null;
  const [best] = candidates.map((index) => ({ index, lines: different(name, index) })).sort((a, b) => b.lines - a.lines || a.index - b.index);
  return best && best.lines > names ? best.index : null;
}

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
      isUnit: cells.every((cell) => UNIT.test(cell)),
      isName: !most(cells, (cell) => CODE.test(cell)) && !most(cells, (cell) => DETAIL.test(cell)),
    };
  }).filter(({ filled }) => filled > 0);
  const columns = { ...NO_COLUMNS };
  const words = all.filter(({ numeric }) => !numeric);
  const name = words.find(({ isName }) => isName) ?? words[0];
  columns.name = name?.index ?? null;
  const at = words.indexOf(name);
  const rest = words.slice(at + 1);
  columns.unit = rest.find(({ isUnit }) => isUnit)?.index ?? null;
  columns.description =
    rest.find(({ isUnit }) => !isUnit)?.index ?? tellsApart(rows, columns.name, words.slice(0, Math.max(at, 0)).map(({ index }) => index));
  // Prices have a currency or come after the name: numbers before it are of the line or a code.
  const numbers = all.filter(({ numeric }) => numeric);
  const signed = numbers.filter((column) => column.signed);
  const after = numbers.filter(({ index }) => index > (columns.name ?? -1));
  const candidates = signed.length > 0 ? signed : after.length > 0 ? after : numbers.filter(({ counts }) => !counts);
  const prices = priceColumns(candidates.map(({ index }) => index), { products: rows, titles: [], currencies, currency });
  if (prices.length === 1) columns.unitPrice = prices[0];
  return { columns, priceUnclear: prices.length > 1 };
}

/** The number in a cell with or without a currency, 0 when there is none. */
const numberIn = (cell = "") => Number(plainDigits(withoutCurrency(cell)) ?? 0);

/** Whether the numbers of two columns go along with each other, like a price and the one for members. */
function goAlong(products: SheetRow[], price: number, other: number): boolean {
  const ratios = products
    .slice(0, 200)
    .map(({ cells }) => numberIn(cells[other]) / numberIn(cells[price]))
    .filter((ratio) => ratio > 0 && Number.isFinite(ratio))
    .sort((a, b) => a - b);
  const middle = ratios[Math.floor(ratios.length / 2)];
  const close = ratios.filter((ratio) => ratio >= middle / 2 && ratio <= middle * 2);
  return ratios.length * 2 >= columnOf(products, price).length && middle >= 0.25 && middle <= 4 && close.length >= 0.8 * ratios.length;
}

/** "TWD", "NT$", "萬元": a title that is only what prices are in. */
const isCurrencyOnly = (title: string) => title.trim() !== "" && /^[百千仟萬\p{P}]*$/u.test(withoutCurrency(title)) && !/^[\s\p{P}]*$/u.test(title);

/** What the titles stand for; `currency` is preferred where there are prices in several. */
function matchTitles({ products, titles, currencies, currency }: Prices): Columns {
  const columns = { ...NO_COLUMNS };
  // Without headings, notes and what a quote comes to, which have no number.
  const lines = products.slice(0, 200).filter(({ cells }) => texts(cells).length > 1 && !cells.some(isAddedUp));
  const numbered = titles.flatMap((title, index) =>
    MAYBE_NUMBERS.has(titleKey(title)) && most(columnOf(lines, index), (cell) => LINE_NUMBER.test(cell)) ? [index] : []
  );
  const free = new Set(titles.keys());
  const priced = [...free].filter((index) => titleFit("unitPrice", titles[index]) !== null || isCurrencyOnly(titles[index]));
  // Without one that is just that, a title may still say price: "FOB price", "Price list".
  const named = [...free].filter((index) => {
    const title = titleText(titles[index]);
    return /價|price/.test(title) && !NOT_THE_PRICE.test(title) && most(columnOf(products, index), isPriceCell);
  });
  const fees = [...free].filter((index) => FEES.has(titleKey(titles[index])));
  const prices = priceColumns([priced, named, fees].find((columns) => columns.length > 0) ?? [], { products, titles, currencies, currency });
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
    const isBefore = (index: number) => !describes || index < description;
    // And "Model | Description | Price" the model.
    const model = [...words, ...(description === null ? [] : [description])]
      .sort((a, b) => a - b)
      .find((index) => (index === description || isBefore(index)) && titled(index, /型號|\bmodel\b/)) ?? null;
    columns.name =
      (numbered.length > 0 ? (model ?? description) : null) ??
      unknown.find((index) => isBefore(index) && (model === null || index < model)) ??
      model ??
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

  const others = [...free].filter((index) => {
    const cells = columnOf(products, index);
    const title = titleText(titles[index]);
    const plain = title.replace(/\(.*?\)/g, " ").trim();
    const isNoPrice = OTHER_NUMBERS.test(title) || (prices.length > 0 && MEASURE.test(plain));
    return !Object.values(columns).includes(index) && (AMOUNT.test(plain) || !isNoPrice) && !countsUp(cells) && most(cells, isNumber);
  });
  // Beside a column that says price, any other whose numbers go along with it may be one too: "實售", "Contractor",
  // "100 pcs". Beside a fee, any numbers may be the rest of the price.
  const isAnother = (index: number) => {
    const title = titleText(titles[index]);
    // "材料" is no second name when there are numbers below it.
    const known = PRODUCT_COLUMNS.some((column) => column !== "name" && titleFit(column, titles[index]) !== null);
    if (known || NOT_THE_PRICE.test(title) || TRADE_TERMS.test(title)) return false;
    return (priced.length === 0 && named.length === 0) || (!isFee(titles[index]) && goAlong(products, prices[0], index));
  };
  const priceUnclear = prices.length > 1 || others.some((index) => prices.length === 0 || isAnother(index));
  if (!priceUnclear) columns.unitPrice = prices[0] ?? null;
  if (columns.description === null) {
    const taken = Object.values(columns);
    const rest = [...free].filter((index) => !taken.includes(index) && !numbered.includes(index) && !countsUp(columnOf(products, index)));
    const codes = rest.filter((index) => CODES.test(titleText(titles[index])));
    const words = rest.filter((index) => !codes.includes(index) && !most(columnOf(products, index), isPriceCell));
    columns.description = tellsApart(products, columns.name, [...words, ...codes]);
  }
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

/** What the lines come to, at the end of a quote or at its head; "以上總價均含稅" is about each of them. */
const SUM = /^(?!.*[均皆都]).*(?:總計|合計|小計|總價|總額|\btotal\b)/;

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
  const own = cells.flatMap((cell, index) =>
    cell.trim() && cell.trim() !== first[index]?.trim() ? [{ cell, above: first[index] ?? "", over: over[index] }] : []
  );
  // "以下單價均含稅" below "品名" is a note and goes on with no title.
  const isOther = (title: string) =>
    titleFit("unitPrice", title) === null && PRODUCT_COLUMNS.some((column) => titleFit(column, title) !== null);
  const ofPrice = (part: (typeof own)[number]) =>
    (aboutPrice(part.cell) && !isOther(part.above)) ||
    (titleFit("unitPrice", part.over) !== null && own.filter(({ over }) => over === part.over).length > 1);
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

/** With the cell above where one only stands for it, and in thousands where that is. */
function withoutDittos(products: SheetRow[]): SheetRow[] {
  let above: SheetRow = { row: 0, cells: [] };
  return products.map((line) => {
    const isDitto = (index: number) => DITTO.test(line.cells[index].trim());
    const inFull = [...line.cells.keys()].filter((index) => (isDitto(index) ? above : line).inFull?.includes(index));
    above = {
      ...line,
      cells: line.cells.map((cell, index) => (isDitto(index) ? (above.cells[index] ?? "") : cell)),
      ...(inFull.length > 0 ? { inFull } : {}),
    };
    return above;
  });
}

/**
 * Finds the titles, which may come after a heading or two and go on in a
 * second row, and what they stand for. Prices are in `currency` unless the
 * table says otherwise.
 */
export function readLayout(rows: SheetRow[], currency: string): TableLayout {
  const isAbove = (row: SheetRow) => isAboveNumbers(row.cells, rows.slice(rows.indexOf(row) + 1));
  const top = rows.slice(0, 15).filter((row, index) => {
    const isTitles = titlesIn(row.cells) > 0 || (row.cells.some(isCurrencyOnly) && isAbove(row));
    return isTitles && !isHeading(row, rows.slice(index + 1));
  });
  const found =
    top.find(({ cells }) => titlesIn(cells, true) >= 2) ??
    top.find(({ cells }) => titlesIn(cells) >= 2) ??
    top.find(isAbove) ??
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
  ...TICKED, "應稅", "應", "課稅", "taxable", "含稅", "內含", "未稅", "外加", "稅內含", "稅外加", "應稅內含", "應稅外加",
]);
const NO = new Set([...NOT_TICKED, "免稅", "免", "零稅率", "不課稅", "exempt"]);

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
  | "notAProduct"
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

/**
 * "1,200" without quotes is two cells of a CSV. Returns what finds the price
 * that a line may have in two. A line longer than the titles always has; no
 * other has where cells with a comma are in quotes, or where the next column
 * is for numbers and the first of the two is a price like the others.
 */
function pricesInTwo(titles: SheetRow | null, products: SheetRow[], price: number): (line: SheetRow) => string | null {
  const whole = ({ cells, commas }: SheetRow): string | null => {
    const [first, rest] = [(cells[price] ?? "").trim(), (cells[price + 1] ?? "").trim()];
    return commas && /(?<!\d)\d{1,3}$/.test(first) && /^\d{3}(?![\d\p{L}])/u.test(rest) ? `${first},${rest}` : null;
  };
  const isQuoted = products.some(({ cells }) => cells.some((cell) => cell.includes(",")));
  const title = titleText(titles?.cells[price + 1] ?? "");
  const isForWords = title === "" || /備註|備注|說明|單位$|note|remark|^units?$/.test(title);
  const next = columnOf(products, price + 1);
  const isForNumbers =
    (OTHER_NUMBERS.test(title) || NOT_THE_PRICE.test(title) || most(next, isNumber, 0.6)) &&
    // The rest of 35,050 is no count, but may be a code.
    (CODES.test(title) || !next.some((cell) => /^0\d/.test(cell)));
  const others = products.flatMap((line) => (whole(line) === null ? [numberIn(line.cells[price])] : [])).filter((value) => value > 0);
  const middle = others.sort((a, b) => a - b)[Math.floor(others.length / 2)];
  const hasThousands = others.some((value) => value >= 1000);
  const distance = (cell: string) => Math.abs(Math.log((numberIn(cell) || 1) / middle));
  return (line) => {
    const both = whole(line);
    if (both === null || (titles !== null && line.cells.length > titles.cells.length)) return both;
    if (isQuoted) return null;
    const isOdd = distance(line.cells[price]) > Math.log(10) && distance(both) < distance(line.cells[price]);
    return !isForWords && (hasThousands || (isForNumbers && !isOdd)) ? null : both;
  };
}

/** The products in a table, at prices before tax. */
export function readProducts(
  { titles, products, ...layout }: TableLayout,
  columns: ColumnMap,
  { currency, taxRateBp, withTax, multiply = true }: PriceReading
): ReadProducts {
  const rows: ProductImportRow[] = [];
  const problems: ImportProblemRow[] = [];
  const seen = new Map<string, number>();
  const { unitPrice } = columns;
  const listWithTax = unitPrice !== null && layout.withTax[unitPrice] === true;
  const priceInTwo = pricesInTwo(titles, products, unitPrice ?? 0);
  const titleOf = (index: number) => titles?.cells[index] ?? "";
  // "1" is a tick too, unless what is below "含稅" are prices.
  const asked = Array.from({ length: tableWidth({ titles, products }) }, (_, index) =>
    unitPrice !== null && goAlong(products, unitPrice, index) ? null : taxAsked(titleOf(index))
  );
  let saysWithTax = listWithTax;
  let scale = 1;

  for (const line of products) {
    const { row, cells, inFull } = line;
    const cell = (column: ProductColumn): string | undefined => {
      const index = columns[column];
      return index === null ? undefined : plainText(cells[index] ?? "");
    };
    // Lines with nothing in any of the columns are only spacing.
    if (!PRODUCT_COLUMNS.some((column) => cell(column))) continue;
    // What a quote comes to may stand beside the column with the names.
    const name = (cell("name") || cells.find(isAddedUp)?.trim() || "").replace(/\s+/g, " ");
    const fail = (problem: ImportProblem, value?: string) =>
      void problems.push({ row, name, problem, ...(value === undefined ? {} : { value }) });

    if (!name) {
      fail("missingName");
      continue;
    }
    if (name.length > MAX_PRODUCT_NAME_LENGTH) {
      fail("nameTooLong");
      continue;
    }
    if (isAddedUp(name)) {
      fail("notAProduct");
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
    if (priceCell !== undefined && unitPrice !== null) {
      const whole = priceInTwo(line);
      if (whole !== null) {
        fail("unreadablePrice", whole);
        continue;
      }
      const standsFor = inFull?.includes(unitPrice) ? 1 : layout.scales[unitPrice];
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

    const remarks = cells.map((text, index) => (index === columns.name || index === unitPrice ? null : taxRemark(text, titleOf(index), asked[index])));

    const taxableCell = cell("isTaxable");
    if (taxableCell !== undefined && columns.isTaxable !== null) {
      // Where it says whether the tax is in the price, there is some.
      product.isTaxable = (remarks[columns.isTaxable] ?? null) === null ? parseTaxable(taxableCell) : true;
      if (product.isTaxable === undefined) {
        fail("unreadableTaxable", taxableCell);
        continue;
      }
    }

    const remark = theOnly(remarks);
    saysWithTax ||= remark ?? listWithTax;
    const included = withTax === undefined ? (remark ?? listWithTax) : withTax && remark !== false;
    if (included && taxRateBp > 0 && product.isTaxable !== false && product.unitPrice) {
      product.unitPrice = fromCents(withoutTax(toCents(product.unitPrice), taxRateBp));
      if (product.description && taxRemark(product.description)) product.description = withoutTaxRemark(product.description);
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
