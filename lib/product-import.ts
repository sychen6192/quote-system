// Turns a table from a spreadsheet into products for the price list: finds
// out which column is what, reads the cells and says what it could not read.
// Pure and client-safe; what is new or changed is up to services/price-list.
import { isSupportedCurrency } from "@/lib/currencies";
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

// Column titles as price lists have them, the most telling first. Compared
// with headerKey(), so "單價（未稅）" and "Unit price *" are found too.
const TITLES: Record<ProductColumn, readonly string[]> = {
  name: [
    "品名", "產品名稱", "商品名稱", "品項名稱", "項目名稱", "服務名稱", "產品", "商品", "品項", "名稱", "項目", "服務項目", "服務",
    "productname", "itemname", "servicename", "name", "product", "item", "service",
  ],
  unitPrice: [
    "未稅單價", "未稅售價", "未稅價", "單價", "售價", "定價", "牌價", "建議售價", "價格", "報價", "價錢",
    "unitprice", "price", "listprice", "rate",
  ],
  unit: ["單位", "計價單位", "銷售單位", "unit", "units", "uom"],
  description: [
    "說明", "規格說明", "產品說明", "商品說明", "規格", "產品規格", "規格型號", "型號規格", "描述", "型號", "內容", "備註",
    "description", "specification", "specifications", "specs", "spec", "details", "notes",
  ],
  currency: ["幣別", "幣種", "貨幣", "currency"],
  isTaxable: ["應稅", "課稅", "是否應稅", "是否課稅", "課稅別", "稅別", "taxable", "tax"],
};

// Longer titles: "2026 建議售價", "產品中文名稱".
const TITLE_PARTS: Partial<Record<ProductColumn, { has: RegExp; not: RegExp }>> = {
  name: {
    has: /品名|名稱|產品|商品|品項|product|item/,
    not: /編號|代號|代碼|料號|品號|貨號|分類|類別|類型|code|number|no\b|id\b|sku|category|type/,
  },
  unitPrice: { has: /單價|售價|定價|價格|price/, not: /成本|進價|進貨|小計|總價|cost|total/ },
};

/** Prices the app adds tax to must not have it already: the user has to choose such a column. */
const INCLUDES_TAX = /(?<![未不]|不包)含稅|(?<!not )incl/i;

function headerKey(title: string): string {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]|【.*?】/g, "")
    .replace(/[\s*:_./-]/g, "");
}

function matchTitles(cells: string[]): ColumnMap {
  const keys = cells.map(headerKey);
  const free = new Set(cells.map((_, index) => index));
  const map = { ...NO_COLUMNS };
  const take = (column: ProductColumn, index: number) => {
    map[column] = index;
    free.delete(index);
  };
  for (const column of PRODUCT_COLUMNS) {
    const allowed = (index: number) =>
      free.has(index) && !(column === "unitPrice" && INCLUDES_TAX.test(cells[index].normalize("NFKC")));
    const exact = TITLES[column].map((title) => keys.findIndex((key, index) => key === title && allowed(index)));
    const found = exact.find((index) => index >= 0);
    if (found !== undefined) take(column, found);
  }
  for (const column of PRODUCT_COLUMNS) {
    const part = TITLE_PARTS[column];
    if (!part || map[column] !== null) continue;
    const index = cells.findIndex((cell, i) => {
      const title = cell.normalize("NFKC").toLowerCase();
      return free.has(i) && part.has.test(title) && !part.not.test(title) && !(column === "unitPrice" && INCLUDES_TAX.test(title));
    });
    if (index >= 0) take(column, index);
  }
  return map;
}

const matched = (map: ColumnMap) => PRODUCT_COLUMNS.filter((column) => map[column] !== null).length;

/** What lists say where the price depends. */
const ON_REQUEST = new Set([
  "面議", "價格面議", "另議", "議價", "詢價", "請詢價", "洽詢", "請洽詢", "電洽", "來電洽詢", "另計", "另行報價", "視現場報價", "依現場報價",
  "ONREQUEST", "PRICEONREQUEST", "UPONREQUEST", "BYQUOTE", "ASK", "CALL", "POA", "TBD", "TBC",
]);

const onRequest = (cell: string) => ON_REQUEST.has(cell.normalize("NFKC").toUpperCase().replace(/\s/g, ""));

/** A number with or without a currency: "1,200", "US$10", "350元"; not "M3". */
const isNumber = (cell: string) =>
  /^(?:[a-z]{3}|[a-z]{0,2}[$€£¥₩₹฿₫₱₪])?\d[\d.,]*[元圓]?$/i.test(cell.normalize("NFKC").replace(/\s/g, ""));

/** What the columns of a table without titles hold, going by their cells. */
function guessByContent(rows: SheetRow[]): ColumnMap {
  const sample = rows.slice(0, 200);
  const width = Math.max(0, ...sample.map(({ cells }) => cells.length));
  const columns = Array.from({ length: width }, (_, index) => {
    const cells = sample.map(({ cells }) => (cells[index] ?? "").trim()).filter(Boolean);
    const numbers = cells.filter((cell) => isNumber(cell) || onRequest(cell)).length;
    return {
      index,
      filled: cells.length,
      numeric: cells.length > 0 && numbers / cells.length >= 0.8,
      short: cells.every((cell) => cell.length <= 4),
    };
  }).filter(({ filled }) => filled > 0);
  const map = { ...NO_COLUMNS };
  const texts = columns.filter(({ numeric }) => !numeric);
  map.name = texts[0]?.index ?? null;
  const rest = texts.slice(1);
  map.unit = rest.find(({ short }) => short)?.index ?? null;
  map.description = rest.find(({ index, short }) => index !== map.unit && !short)?.index ?? null;
  // Prices come last: a number before them is a quantity or a position.
  map.unitPrice = columns.filter(({ numeric }) => numeric).at(-1)?.index ?? null;
  return map;
}

export type TableLayout = {
  /** the row of titles, or null when the table starts with products */
  titles: SheetRow | null;
  products: SheetRow[];
  columns: ColumnMap;
};

/** Finds the titles, which may come after a heading or two, and what they stand for. */
export function readLayout(rows: SheetRow[]): TableLayout {
  const candidates = rows.slice(0, 15).map((row) => ({ row, map: matchTitles(row.cells) }));
  const found =
    candidates.find(({ map }) => matched(map) >= 2) ??
    candidates.slice(0, 1).find(({ row, map }) => matched(map) === 1 && !row.cells.some(isNumber));
  if (!found) return { titles: null, products: rows, columns: guessByContent(rows) };
  const products = rows.slice(rows.indexOf(found.row) + 1);
  const columns = found.map;
  if (columns.name === null) {
    const taken = new Set(Object.values(columns));
    const guess = guessByContent(
      products.map(({ row, cells }) => ({ row, cells: cells.map((cell, index) => (taken.has(index) ? "" : cell)) }))
    );
    columns.name = guess.name;
  }
  return { titles: found.row, products, columns };
}

/** How many columns there are to choose from. */
export function tableWidth({ titles, products }: Pick<TableLayout, "titles" | "products">): number {
  return Math.max(titles?.cells.length ?? 0, ...products.slice(0, 200).map(({ cells }) => cells.length), 0);
}

// --- Cells -------------------------------------------------------------------

function currencySigns(currency: string): string[] {
  const signs = new Set(["$", "元", "圓", currency.toUpperCase()]);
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

/** The digits of a price with a dot for the decimals, or null when it is not written like a number. */
function plainDigits(text: string): string | null {
  if (/^\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d*)?$/.test(text)) return text.replace(/,/g, "");
  if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(text)) return text.replace(/\./g, "").replace(",", ".");
  if (/^\d{1,3}(?:\.\d{3}){2,}$/.test(text)) return text.replace(/\./g, "");
  return /^\d+(?:[.,]\d*)?$/.test(text) ? text.replace(",", ".") : null;
}

/**
 * "NT$1,200", "1,200 元" or "１２００" → 1200, "面議" → null, or what is wrong
 * with it: "US$10" cannot be read in a list in TWD.
 */
export function readPrice(cell: string, currency: string): number | null | ImportProblem {
  let signs = signsOf.get(currency);
  if (!signs) signsOf.set(currency, (signs = currencySigns(currency)));
  if (onRequest(cell)) return null;
  let text = cell.normalize("NFKC").toUpperCase().replace(/[\s'’]/g, "");
  const sign = signs.find((candidate) => text.includes(candidate));
  if (sign) text = text.replace(sign, "");
  // Excel's accounting format shows nothing as a dash.
  if (/^[-–—]*$/.test(text)) return "missingPrice";
  const negative = /^\(.*\)$|^-/.test(text);
  const digits = plainDigits(text.replace(/^\((.*)\)$/, "$1").replace(/^-/, ""));
  if (digits === null) return "unreadablePrice";
  const value = Number(digits);
  if (negative && value !== 0) return "negativePrice";
  if (value > MAX_UNIT_PRICE) return "priceTooLarge";
  // "1.200" may stand for twelve hundred, so its zeros count.
  if (/^\d{1,3}\.\d{3}$/.test(digits) || !hasAtMostDecimals(value, 2)) return "priceDecimals";
  return value;
}

const YES = new Set(["應稅", "應", "課稅", "是", "有", "要", "y", "yes", "true", "1", "v", "✓", "✔", "o", "○", "taxable"]);
const NO = new Set(["免稅", "免", "零稅率", "不課稅", "否", "不", "無", "n", "no", "false", "0", "x", "✗", "✕", "×", "exempt", "0%"]);

/** Undefined when it says neither; an empty cell is taxable, like a new line of a quote. */
export function parseTaxable(cell: string): boolean | undefined {
  const text = cell.normalize("NFKC").trim().toLowerCase();
  if (text === "" || YES.has(text)) return true;
  return NO.has(text) ? false : undefined;
}

const CURRENCY_WORDS: Record<string, string> = {
  台幣: "TWD", 臺幣: "TWD", 新台幣: "TWD", 新臺幣: "TWD", NTD: "TWD", NT$: "TWD", NT: "TWD",
  美金: "USD", 美元: "USD", US$: "USD",
  人民幣: "CNY", RMB: "CNY", 日幣: "JPY", 日圓: "JPY", 日元: "JPY", 港幣: "HKD", HK$: "HKD", 歐元: "EUR", 英鎊: "GBP",
};

/** Null when empty, undefined when there is no such currency. */
export function parseCurrency(cell: string): string | null | undefined {
  const text = cell.normalize("NFKC").trim().toUpperCase();
  if (text === "") return null;
  const code = Object.hasOwn(CURRENCY_WORDS, text) ? CURRENCY_WORDS[text] : text;
  return isSupportedCurrency(code) ? code : undefined;
}

// Exports put an apostrophe before text that a spreadsheet would calculate.
const plainText = (cell: string) => cell.trim().replace(/^'(?=[=+\-@])/, "");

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

export type ReadProducts = { rows: ProductImportRow[]; problems: ImportProblemRow[] };

/** What makes two lines the same product; the database has the same rule. */
const identity = (row: ProductImportRow) =>
  [row.name, row.description ?? "", row.currency].map((part) => part.toLowerCase()).join("\u0000");

/** The products in a table; `currency` is what a line without one is priced in. */
export function readProducts(lines: SheetRow[], columns: ColumnMap, currency: string): ReadProducts {
  const rows: ProductImportRow[] = [];
  const problems: ImportProblemRow[] = [];
  const seen = new Map<string, number>();

  for (const { row, cells } of lines) {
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
    if (priceCell !== undefined) {
      const price = readPrice(priceCell, product.currency);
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

    const key = identity(product);
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      fail("duplicate", String(earlier));
      continue;
    }
    seen.set(key, row);
    rows.push(product);
  }
  return { rows, problems };
}
