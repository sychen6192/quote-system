// Reads the cells of a table that was copied out of a spreadsheet, or saved
// as CSV or .xlsx. Runs in the browser, so a file never has to be uploaded
// before its contents have been checked.

export type SheetRow = {
  /** 1-based, as the spreadsheet counts */
  row: number;
  cells: string[];
  /** commas separate the cells, and one of them may have been in a number */
  commas?: true;
  /** cells (0-based) that Excel shows in thousands, and that are here in full */
  inFull?: number[];
};

export type Sheet = { name: string; rows: SheetRow[] };

/** What is further to the right is no part of a price list. */
const MAX_COLUMNS = 256;

const hasText = (cells: string[]) => cells.some((cell) => cell.trim() !== "");

// --- Text: CSV, TSV and what a spreadsheet puts on the clipboard ------------

/**
 * UTF-8, or UTF-16 with a byte order mark; anything else was written by an
 * Excel that saves "CSV" in the Windows code page, which is Big5 in Taiwan.
 */
export function decodeText(bytes: Uint8Array, codePage: "big5" | "windows-1252" = "big5"): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder(codePage).decode(bytes);
  }
}

/** Not a picture, a PDF or some other file whose bytes are no text. */
export function isText(bytes: Uint8Array): boolean {
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  const pdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  return utf16 || (!pdf && !bytes.subarray(0, 8192).includes(0));
}

/** Tabs when there are any; else what separates more cells in the first lines. */
function detectDelimiter(text: string): string {
  const lines = text.slice(0, 20_000).split(/\r\n?|\n/, 10);
  if (lines.some((line) => line.includes("\t"))) return "\t";
  // Without the cells in quotes, which may contain either.
  const bare = lines.join("\n").replace(/(^|[,;\n])"(?:[^"]|"")*"(?=[,;\n]|$)/g, "$1");
  return bare.split(";").length > bare.split(",").length ? ";" : ",";
}

/** Where a cell is, and how many the longest line before it has. */
type Place = { column: number; width: number };

/**
 * Whether what stands between two quotes is no cell, but goes from one that is
 * all there is in a cell and stands for the one above, to the next or to the
 * inches of a size: `⇥M4⇥38⏎`, `⇥20⇥1/2`.
 */
function isBetweenMarks(value: string, next: string | undefined, delimiter: string, { column, width }: Place): boolean {
  if (value[0] === delimiter) return value.endsWith(delimiter) || /[\r\n]|\d$/.test(value);
  if (value[0] !== "\n" && value[0] !== "\r") return false;
  if (value.endsWith(delimiter) || (delimiter === "\t" && value.includes("\t"))) return true;
  // In the last column it is no cell when more of them follow, or when all of a line is in it.
  const line = value.slice(Math.max(value.lastIndexOf("\n"), value.lastIndexOf("\r")) + 1);
  return column === width - 1 && (next === delimiter || (/\d$/.test(line) && line.split(delimiter).length === width));
}

/**
 * A field in quotes (RFC 4180) starting at `start`, or null when what follows
 * the closing quote shows that the quotes belong to the text: 1/2" pipe, or
 * one on its own (see isBetweenMarks).
 */
function readQuoted(text: string, start: number, delimiter: string, place: Place): { value: string; end: number } | null {
  let value = "";
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] !== '"') {
      value += text[i];
    } else if (text[i + 1] === '"') {
      value += '"';
      i++;
    } else {
      const next = text[i + 1];
      const isEnd = next === undefined || next === delimiter || next === "\n" || next === "\r";
      return isEnd && !isBetweenMarks(value, next, delimiter, place) ? { value, end: i + 1 } : null;
    }
  }
  return null;
}

/** The rows of a delimited text that have anything in them. */
export function parseText(text: string): SheetRow[] {
  let source = text.replace(/^\uFEFF/, "");
  let delimiter = "";
  // Excel's own way of naming the separator, on a line of its own.
  const declared = /^sep=(.)\r?\n/i.exec(source);
  if (declared) {
    delimiter = declared[1];
    source = source.slice(declared[0].length);
  }
  delimiter ||= detectDelimiter(source);

  const rows: SheetRow[] = [];
  let width = 0;
  let cells: string[] = [];
  let row = 1;
  const endRow = () => {
    if (hasText(cells)) rows.push(delimiter === "," ? { row, cells, commas: true } : { row, cells });
    width = Math.max(width, cells.length);
    cells = [];
    row++;
  };
  const add = (cell: string) => {
    if (cells.length < MAX_COLUMNS) cells.push(cell);
  };
  let i = 0;
  while (i < source.length) {
    // What is written by hand may have a space before the quotes: Bolt, "M3, zinc"
    let start = i;
    while (source[start] === " " && delimiter !== "\t") start++;
    const quoted = source[start] === '"' ? readQuoted(source, start, delimiter, { column: cells.length, width }) : null;
    if (quoted) {
      add(quoted.value.replace(/\r\n?/g, "\n"));
      i = quoted.end;
    } else {
      let end = i;
      while (end < source.length && source[end] !== delimiter && source[end] !== "\n" && source[end] !== "\r") end++;
      add(source.slice(i, end));
      i = end;
    }
    if (source[i] === delimiter) {
      i++;
      // A separator at the very end leaves one more, empty cell.
      if (i === source.length) add("");
      continue;
    }
    if (source[i] === "\r") i++;
    if (source[i] === "\n") i++;
    endRow();
  }
  if (cells.length > 0) endRow();
  return rows;
}

// --- .xlsx: a zip archive of XML files (ECMA-376) ---------------------------

/** What an .xlsx file unpacks to at most, against archives made to fill the memory. */
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024;

const signature = (bytes: Uint8Array, ...expected: number[]) =>
  expected.every((byte, index) => bytes[index] === byte);

export const isXlsx = (bytes: Uint8Array) => signature(bytes, 0x50, 0x4b, 0x03, 0x04);
/** Excel 97–2003 (.xls), which nothing here can read; also a password-protected .xlsx. */
export const isLegacyWorkbook = (bytes: Uint8Array) => signature(bytes, 0xd0, 0xcf, 0x11, 0xe0);

export class UnreadableWorkbookError extends Error {}

type ZipEntry = { method: number; data: Uint8Array };

function readZip(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const entries = new Map<string, ZipEntry>();
  try {
    // The directory's end record is last, before a comment of up to 64 KB.
    let end = bytes.length - 22;
    while (u32(end) !== 0x06054b50) end--;
    let at = u32(end + 16);
    for (let left = u16(end + 10); left > 0; left--) {
      if (u32(at) !== 0x02014b50) throw new UnreadableWorkbookError("bad directory entry");
      const [nameLength, extraLength, commentLength] = [u16(at + 28), u16(at + 30), u16(at + 32)];
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      const header = u32(at + 42);
      const start = header + 30 + u16(header + 26) + u16(header + 28);
      entries.set(name.replace(/\\/g, "/"), {
        method: u16(at + 10),
        data: bytes.subarray(start, start + u32(at + 20)),
      });
      at += 46 + nameLength + extraLength + commentLength;
    }
  } catch (error) {
    throw error instanceof UnreadableWorkbookError ? error : new UnreadableWorkbookError("not a zip archive");
  }
  return entries;
}

/** Unpacks entries as text and keeps count of how much that was. */
function unpacker(entries: Map<string, ZipEntry>) {
  let budget = MAX_UNPACKED_BYTES;
  return async (name: string): Promise<string | null> => {
    const entry = entries.get(name);
    if (!entry) return null;
    if (entry.method !== 0 && entry.method !== 8) throw new UnreadableWorkbookError("unknown compression");
    const packed = new Blob([entry.data as Uint8Array<ArrayBuffer>]).stream();
    const reader = (
      entry.method === 8 ? packed.pipeThrough(new DecompressionStream("deflate-raw")) : packed
    ).getReader();
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw new UnreadableWorkbookError("damaged archive");
      });
      if (done) return text + decoder.decode();
      budget -= value.byteLength;
      if (budget < 0) {
        await reader.cancel();
        throw new UnreadableWorkbookError("too large");
      }
      text += decoder.decode(value, { stream: true });
    }
  };
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function xmlText(text: string): string {
  return (
    text
      .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (match, decimal, hex, name) => {
        if (name) return NAMED_ENTITIES[name] ?? match;
        const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : "";
      })
      // How Excel writes characters that XML does not allow or would change.
      .replace(/_x([\da-f]{4})_/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
      .replace(/\r\n?/g, "\n")
  );
}

type XmlElement = { start: number; end: number; attributes: string; content: string };

/** What is in a tag up to its end; a ">" in quotes is none. */
const ATTRIBUTES = /(?:[^>"']+|"[^"]*"|'[^']*')*/y;

/**
 * Every <name …>…</name> or <name …/>, whatever its namespace prefix. Stops
 * where one has no end: to look for the end of each that follows takes forever
 * in a file made to do that.
 */
function* elements(xml: string, name: string): Generator<XmlElement> {
  const opening = new RegExp(`<(?:\\w+:)?${name}(?=[\\s/>])`, "g");
  const closing = new RegExp(`</(?:\\w+:)?${name}>`, "g");
  for (let match = opening.exec(xml); match; match = opening.exec(xml)) {
    ATTRIBUTES.lastIndex = opening.lastIndex;
    const [attributes] = ATTRIBUTES.exec(xml)!;
    let [content, end] = ["", opening.lastIndex + attributes.length + 1];
    if (xml[end - 1] !== ">") return;
    if (!attributes.endsWith("/")) {
      closing.lastIndex = end;
      const close = closing.exec(xml);
      if (!close) return;
      [content, end] = [xml.slice(end, close.index), closing.lastIndex];
    }
    yield { start: match.index, end, attributes, content };
    opening.lastIndex = end;
  }
}

function attribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
  return match ? xmlText(match[1] ?? match[2]) : undefined;
}

const isStruck = (font: string) => /<(?:\w+:)?strike(?=[\s/>])(?!\s+val="(?:0|false)")/.test(font);

type StringItem = {
  text: string;
  /** the part with a font of its own, which stays when the one of its cell is struck through */
  own: string;
};

/** A string item without the readings over Japanese text and what is struck through. */
function stringItem(xml: string): StringItem {
  const read = (parts: string[]) =>
    parts.flatMap((part) => [...elements(part, "t")].map(({ content }) => xmlText(content))).join("");
  let text = "";
  let end = 0;
  for (const reading of elements(xml, "rPh")) {
    text += xml.slice(end, reading.start);
    end = reading.end;
  }
  text += xml.slice(end);
  const runs = [...elements(text, "r")].map(({ content }) => content);
  if (runs.length === 0) return { text: read([text]), own: "" };
  const shown = runs.filter((run) => !isStruck(run));
  return { text: read(shown), own: read(shown.filter((run) => /<(?:\w+:)?rPr(?=[\s/>])/.test(run))) };
}

/** "AB12" → 27 */
function columnIndex(reference: string): number {
  let index = 0;
  for (const char of reference.toUpperCase()) {
    if (char < "A" || char > "Z") break;
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return index - 1;
}

// What a cell shows is its number and its format: a price of 35.3333 is 35.33,
// 12.5 is US$12.5 and 46024 is a date. Cells that are pasted have it that way.

/** One of the parts of a format, which are for numbers above zero, below it and for zero, or for those that meet a condition. */
type NumberFormat = {
  condition: ((value: number) => boolean) | null;
  /** its text, which is all there is to see where a number has no place */
  text: string;
  /** whether a number has a place, and a zero too: "#,###" leaves that out */
  shows: "text" | "numbers" | "zero";
  /** before the number, "" for none */
  currency: string;
  /** null: as many as there are */
  decimals: number | null;
  /** zeros go before it up to this many digits: 0805 */
  digits: number;
  percent: boolean;
  /** the parts of a date that are shown, "" when it is none */
  date: string;
  /** "#,##0,": a comma after the last digit leaves out three of them */
  inThousands: boolean;
};

type CellFormat = {
  numbers: NumberFormat[];
  /** what becomes of text, with @ where it goes; null: nothing */
  text: string | null;
};

/** Formats that a file has only the number of; the others show what is stored. */
const BUILT_IN_FORMATS: Record<number, string> = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  5: "$#,##0",
  6: "$#,##0",
  7: "$#,##0.00",
  8: "$#,##0.00",
  9: "0%",
  10: "0.00%",
  ...Object.fromEntries([14, 15, 22, 27, 28, 29, 30, 31, 36, 50, 51, 54, 57, 58].map((id) => [id, "y/m/d"])),
  16: "m/d",
  17: "y/m",
  37: "#,##0",
  38: "#,##0",
  39: "#,##0.00",
  40: "#,##0.00",
  // For accounting, with a dash for zero.
  41: '#,##0;-#,##0;"-"',
  42: '$#,##0;-$#,##0;$"-"',
  43: '#,##0.00;-#,##0.00;"-"',
  44: '$#,##0.00;-$#,##0.00;$"-"',
};

/** "text", \x, [$US$-409], [>=1000], [Red], the space of _x or *x, or a character of the pattern. */
const FORMAT_PARTS =
  /"([^"]*)"|\\([^])|\[\$([^\]-]*)[^\]]*\]|\[(<=|>=|<>|[<>=])(-?[\d.]+)\]|\[[^\]]*\]|([_*][^])|([^])/g;

/** Text in a format that is a currency and nothing else; not "個" or "元/個". */
const CURRENCY_TEXT = /^(?:[A-Z]{0,3}\p{Sc}|[A-Z]{3}|[^\s\d/]{0,3}[元圓幣鎊銖盾])$/u;

const CONDITIONS: Record<string, (value: number, limit: number) => boolean> = {
  "<": (value, limit) => value < limit,
  "<=": (value, limit) => value <= limit,
  ">": (value, limit) => value > limit,
  ">=": (value, limit) => value >= limit,
  "=": (value, limit) => value === limit,
  "<>": (value, limit) => value !== limit,
};

function parseFormat(code: string): CellFormat {
  const parts: RegExpMatchArray[][] = [[]];
  // Excel takes up to 255 characters.
  for (const token of code.slice(0, 1000).matchAll(FORMAT_PARTS)) {
    if (token[0] === ";") parts.push([]);
    else parts.at(-1)!.push(token);
  }
  // The fourth part is for text, or else the last one if text has a place in it.
  const last = parts.at(-1)!;
  const forText = parts[3] ?? (parts.length > 1 && last.some(([token]) => token === "@") ? last : null);
  return {
    numbers: parts.filter((tokens, index) => index < 3 && tokens !== forText).map(parseNumberFormat),
    text: forText && forText.map((token) => literal(token) ?? token[0]).join("").trim(),
  };
}

/** What a part of a format writes as it is; null for the places of digits and the like. */
function literal([token, quoted, escaped, named, , , space]: RegExpMatchArray): string | null {
  if (space !== undefined) return " ";
  if (token.startsWith("[")) return named ?? "";
  return quoted ?? escaped ?? (/[\w#?.,%@]/.test(token) ? null : token);
}

function parseNumberFormat(tokens: RegExpMatchArray[]): NumberFormat {
  let pattern = "";
  let currency = "";
  let condition: NumberFormat["condition"] = null;
  const texts = [""];
  for (const [, quoted, escaped, named, operator, limit, , plain] of tokens) {
    if (operator) condition = (value) => CONDITIONS[operator](value, Number(limit));
    const text = quoted ?? escaped ?? (plain === "$" ? plain : undefined);
    if (text !== undefined) texts[texts.length - 1] += text;
    else {
      texts.push("");
      pattern += plain?.toLowerCase() ?? "";
    }
    currency ||= named?.trim() ?? "";
  }
  currency ||= texts.map((text) => text.trim()).find((text) => CURRENCY_TEXT.test(text)) ?? "";

  const format: NumberFormat = {
    condition,
    text: tokens.map((token) => literal(token) ?? "").join("").trim(),
    shows: "zero",
    currency,
    decimals: null,
    digits: 0,
    percent: false,
    date: "",
    inThousands: /[0#?],+(?![0#?,])/.test(pattern),
  };
  if (/general|@/.test(pattern)) return format;
  if (!/[0#?]/.test(pattern)) {
    // Without a day or a year, the m of "h:mm" are minutes.
    if (/[dye]/.test(pattern) && pattern.includes("m")) {
      format.date = `${/[ye]/.test(pattern) ? "y" : ""}m${pattern.includes("d") ? "d" : ""}`;
    }
    return /[dyemhs]/.test(pattern) ? format : { ...format, shows: "text" };
  }
  if (!pattern.includes("0")) format.shows = "numbers";
  // Fractions, powers of ten and "in thousands" are shown as the number itself.
  if (format.inThousands || /\/|e[+-]/.test(pattern)) return format;
  return {
    ...format,
    decimals: /\.([0#?]*)/.exec(pattern)?.[1].length ?? 0,
    digits: /^0+$/.test(pattern) ? pattern.length : 0,
    percent: pattern.includes("%"),
  };
}

const GENERAL = parseFormat("General");

/** The part of a format that is for a number. */
function formatFor(value: number, numbers: NumberFormat[]): NumberFormat {
  if (numbers.some(({ condition }) => condition)) {
    const others = numbers.find(({ condition }) => !condition) ?? GENERAL.numbers[0];
    return numbers.find(({ condition }) => condition?.(value)) ?? others;
  }
  const [first, second = first, third = first] = numbers;
  return value > 0 ? first : value < 0 ? second : third;
}

/** Half a unit goes up, also where binary numbers fall just short of it: 1.005 is 1.01. */
function roundTo(value: number, decimals: number): number {
  const [digits, exponent = "0"] = String(Math.abs(value)).split("e");
  const units = Math.round(Number(`${digits}e${Number(exponent) + decimals}`));
  const rounded = Math.sign(value) * Number(`${units}e-${decimals}`);
  return Number.isFinite(rounded) ? rounded : value;
}

/** Days from 1970 back to where Excel starts to count, on Windows and on old Macs. */
const EPOCH = 25_569;
const EPOCH_1904 = 24_107;

function shownNumber(value: number, { numbers }: CellFormat, epoch: number): string {
  const { text, shows, currency, decimals, digits, percent, date } = formatFor(value, numbers);
  if (shows === "text") return text;
  if (date && value >= 1) {
    const day = new Date((value - epoch) * 86_400_000);
    const parts: Record<string, number> = { y: day.getUTCFullYear(), m: day.getUTCMonth() + 1, d: day.getUTCDate() };
    if (!Number.isNaN(parts.d)) return [...date].map((part) => parts[part]).join("/");
  }
  // Numbers are stored in binary: 1234.56 may be 1234.5599999999999.
  const exact = Number((percent ? value * 100 : value).toPrecision(15));
  const rounded = decimals === null ? exact : roundTo(exact, decimals);
  // A dash for nothing, as in accounting, or whatever else is written there.
  if (rounded === 0 && shows === "numbers") return text;
  return `${currency}${String(rounded).padStart(digits, "0")}${percent ? "%" : ""}`;
}

type CellStyle = { format: CellFormat; struck: boolean };

const PLAIN: CellStyle = { format: GENERAL, struck: false };

/** The styles that cells of a workbook name. */
function readStyles(xml: string): CellStyle[] {
  const codes = new Map(Object.entries(BUILT_IN_FORMATS).map(([id, code]) => [Number(id), code]));
  for (const { content } of elements(xml, "numFmts")) {
    for (const { attributes } of elements(content, "numFmt")) {
      codes.set(Number(attribute(attributes, "numFmtId")), attribute(attributes, "formatCode") ?? "");
    }
  }
  const parsed = new Map<number, CellFormat>();
  const [fonts] = elements(xml, "fonts");
  const struck = [...elements(fonts?.content ?? "", "font")].map(({ content }) => isStruck(content));
  const [styles] = elements(xml, "cellXfs");
  return [...elements(styles?.content ?? "", "xf")].map(({ attributes }) => {
    const id = Number(attribute(attributes, "numFmtId"));
    const format = parsed.get(id) ?? parseFormat(codes.get(id) || "General");
    parsed.set(id, format);
    return { format, struck: struck[Number(attribute(attributes, "fontId"))] ?? false };
  });
}

type Workbook = { strings: StringItem[]; styles: CellStyle[]; epoch: number };

type Cell = { text: string; inFull?: boolean };

function readCell(attributes: string, content: string, { strings, styles, epoch }: Workbook): Cell {
  const { format, struck } = styles[Number(attribute(attributes, "s") ?? 0)] ?? PLAIN;
  const shownText = (text: string): Cell => ({
    text: format.text === null || text === "" ? text : format.text.replace("@", () => text),
  });
  const type = attribute(attributes, "t");
  if (type === "inlineStr") {
    const { text, own } = stringItem(content);
    return shownText(struck ? own : text);
  }
  const [value] = elements(content, "v");
  if (!value) return { text: "" };
  const text = xmlText(value.content);
  if (type === "s") {
    const item = strings[Number(text)];
    return shownText((struck ? item?.own : item?.text) ?? "");
  }
  if (struck) return { text: "" };
  if (type === "b") return { text: text === "1" ? "TRUE" : "FALSE" };
  if (type === "str") return shownText(text);
  const number = Number(text);
  if (type === "e" || type === "d" || !Number.isFinite(number) || text.trim() === "") return { text };
  return { text: shownNumber(number, format, epoch), inFull: formatFor(number, format.numbers).inThousands };
}

const isHidden = (attributes: string) => /^(?:1|true)$/.test(attribute(attributes, "hidden") ?? "");

/** Cells of a sheet up to its last one in each row, with room for lists of every size. */
const MAX_CELLS = 2_000_000;

/** What is to be seen of a sheet: rows and columns that are hidden stay out, like hidden sheets. */
function readSheet(xml: string, workbook: Workbook): SheetRow[] {
  const hidden = new Set<number>();
  let columns = 0;
  for (const { attributes } of elements(xml, "col")) {
    // Each is for one column or more, so there cannot be more of them.
    if (++columns > MAX_COLUMNS) break;
    if (!isHidden(attributes)) continue;
    const last = Math.min(Number(attribute(attributes, "max")), MAX_COLUMNS);
    for (let column = Number(attribute(attributes, "min")); column <= last; column++) hidden.add(column - 1);
  }

  const rows: SheetRow[] = [];
  let next = 1;
  let size = 0;
  for (const { attributes, content } of elements(xml, "row")) {
    const row = Number(attribute(attributes, "r")) || next;
    next = row + 1;
    if (isHidden(attributes)) continue;
    const cells: string[] = [];
    const inFull: number[] = [];
    let column = 0;
    for (const cell of elements(content, "c")) {
      const reference = attribute(cell.attributes, "r");
      if (reference) column = columnIndex(reference);
      if (column < 0 || column >= MAX_COLUMNS) break;
      const shown = hidden.has(column) ? { text: "" } : readCell(cell.attributes, cell.content, workbook);
      if (shown.text !== "") {
        while (cells.length < column) cells.push("");
        cells[column] = shown.text;
        if (shown.inFull) inFull.push(column);
      }
      column++;
    }
    size += cells.length;
    if (size > MAX_CELLS) throw new UnreadableWorkbookError("too large");
    if (hasText(cells)) rows.push(inFull.length > 0 ? { row, cells, inFull } : { row, cells });
  }

  // One cell over several rows, such as a name beside its sizes, belongs to each of them.
  const byRow = new Map(rows.map((entry) => [entry.row, entry]));
  const end = rows.at(-1)?.row ?? 0;
  let steps = 0;
  for (const { attributes } of elements(xml, "mergeCell")) {
    const range = /^([A-Z]+)(\d+):[A-Z]+(\d+)$/.exec(attribute(attributes, "ref") ?? "");
    if (!range) continue;
    const column = columnIndex(range[1]);
    const first = byRow.get(Number(range[2]));
    const text = first?.cells[column];
    for (let row = Number(range[2]) + 1; text && row <= Math.min(Number(range[3]), end); row++) {
      // They do not overlap, except in a file made to take long.
      if (++steps > MAX_CELLS) return rows;
      const entry = byRow.get(row);
      if (!entry || entry.cells[column]) continue;
      while (entry.cells.length <= column) entry.cells.push("");
      entry.cells[column] = text;
      if (first.inFull?.includes(column)) entry.inFull = [...(entry.inFull ?? []), column];
    }
  }
  return rows;
}

/** The sheets of an .xlsx workbook that are not hidden and have something in them, as Excel shows them. */
export async function readXlsx(bytes: Uint8Array): Promise<Sheet[]> {
  const read = unpacker(readZip(bytes));
  const workbook = await read("xl/workbook.xml");
  if (workbook === null) throw new UnreadableWorkbookError("no workbook");
  const targets = new Map<string, string>();
  for (const { attributes } of elements((await read("xl/_rels/workbook.xml.rels")) ?? "", "Relationship")) {
    const target = attribute(attributes, "Target") ?? "";
    targets.set(attribute(attributes, "Id") ?? "", target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  const [properties] = elements(workbook, "workbookPr");
  const contents: Workbook = {
    strings: [...elements((await read("xl/sharedStrings.xml")) ?? "", "si")].map(({ content }) => stringItem(content)),
    styles: readStyles((await read("xl/styles.xml")) ?? ""),
    epoch: /date1904="(?:1|true)"/.test(properties?.attributes ?? "") ? EPOCH_1904 : EPOCH,
  };

  const sheets: Sheet[] = [];
  for (const { attributes } of elements(workbook, "sheet")) {
    if (/hidden/i.test(attribute(attributes, "state") ?? "")) continue;
    const id = attribute(attributes, "\\w+:id") ?? "";
    const xml = await read(targets.get(id) ?? "");
    const rows = xml === null ? [] : readSheet(xml, contents);
    if (rows.length > 0) sheets.push({ name: attribute(attributes, "name") ?? "", rows });
  }
  return sheets;
}
