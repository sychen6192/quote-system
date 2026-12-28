// Reads the cells of a table that was copied out of a spreadsheet, or saved
// as CSV or .xlsx. Runs in the browser, so a file never has to be uploaded
// before its contents have been checked.

export type SheetRow = {
  /** 1-based, as the spreadsheet counts */
  row: number;
  cells: string[];
};

export type Sheet = { name: string; rows: SheetRow[] };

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

/**
 * A field in quotes (RFC 4180) starting at `start`, or null when what follows
 * the closing quote shows that the quotes belong to the text: 1/2" pipe.
 */
function readQuoted(text: string, start: number, delimiter: string): { value: string; end: number } | null {
  let value = "";
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] !== '"') {
      value += text[i];
    } else if (text[i + 1] === '"') {
      value += '"';
      i++;
    } else {
      const next = text[i + 1];
      const closed = next === undefined || next === delimiter || next === "\n" || next === "\r";
      return closed ? { value, end: i + 1 } : null;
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
  let cells: string[] = [];
  let row = 1;
  const endRow = () => {
    if (hasText(cells)) rows.push({ row, cells });
    cells = [];
    row++;
  };
  let i = 0;
  while (i < source.length) {
    const quoted = source[i] === '"' ? readQuoted(source, i, delimiter) : null;
    if (quoted) {
      cells.push(quoted.value.replace(/\r\n?/g, "\n"));
      i = quoted.end;
    } else {
      let end = i;
      while (end < source.length && source[end] !== delimiter && source[end] !== "\n" && source[end] !== "\r") end++;
      cells.push(source.slice(i, end));
      i = end;
    }
    if (source[i] === delimiter) {
      i++;
      // A separator at the very end leaves one more, empty cell.
      if (i === source.length) cells.push("");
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

/** Every <name …>…</name> or <name …/>, whatever its namespace prefix. */
function* elements(xml: string, name: string): Generator<{ attributes: string; content: string }> {
  const pattern = new RegExp(`<(?:\\w+:)?${name}(?=[\\s/>])([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, "g");
  for (const match of xml.matchAll(pattern)) yield { attributes: match[1], content: match[2] ?? "" };
}

function attribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
  return match ? xmlText(match[1] ?? match[2]) : undefined;
}

/** The text of a string item: its runs, without the readings over Japanese text. */
function stringItem(xml: string): string {
  let text = "";
  for (const { content } of elements(xml.replace(/<(?:\w+:)?rPh[\s>][\s\S]*?<\/(?:\w+:)?rPh>/g, ""), "t")) {
    text += xmlText(content);
  }
  return text;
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

/** The widest sheet Excel has; a reference beyond it is not one. */
const MAX_COLUMNS = 16_384;

function cellText(attributes: string, content: string, strings: string[]): string {
  const type = attribute(attributes, "t");
  if (type === "inlineStr") return stringItem(content);
  const [value] = elements(content, "v");
  if (!value) return "";
  const text = xmlText(value.content);
  if (type === "s") return strings[Number(text)] ?? "";
  if (type === "b") return text === "1" ? "TRUE" : "FALSE";
  if (type === "str" || type === "e" || type === "d") return text;
  // Numbers are stored in binary: 1234.56 may be 1234.5599999999999.
  const number = Number(text);
  return Number.isFinite(number) && text.trim() !== "" ? String(Number(number.toPrecision(15))) : text;
}

function readSheet(xml: string, strings: string[]): SheetRow[] {
  const rows: SheetRow[] = [];
  let next = 1;
  for (const { attributes, content } of elements(xml, "row")) {
    const row = Number(attribute(attributes, "r")) || next;
    next = row + 1;
    const cells: string[] = [];
    let column = 0;
    for (const cell of elements(content, "c")) {
      const reference = attribute(cell.attributes, "r");
      if (reference) column = columnIndex(reference);
      if (column < 0 || column >= MAX_COLUMNS) break;
      const text = cellText(cell.attributes, cell.content, strings);
      if (text !== "") {
        while (cells.length < column) cells.push("");
        cells[column] = text;
      }
      column++;
    }
    if (hasText(cells)) rows.push({ row, cells });
  }
  return rows;
}

/** The sheets of an .xlsx workbook that are not hidden and have something in them. */
export async function readXlsx(bytes: Uint8Array): Promise<Sheet[]> {
  const read = unpacker(readZip(bytes));
  const workbook = await read("xl/workbook.xml");
  if (workbook === null) throw new UnreadableWorkbookError("no workbook");
  const targets = new Map<string, string>();
  for (const { attributes } of elements((await read("xl/_rels/workbook.xml.rels")) ?? "", "Relationship")) {
    const target = attribute(attributes, "Target") ?? "";
    targets.set(attribute(attributes, "Id") ?? "", target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  const strings = [...elements((await read("xl/sharedStrings.xml")) ?? "", "si")].map(({ content }) =>
    stringItem(content)
  );

  const sheets: Sheet[] = [];
  for (const { attributes } of elements(workbook, "sheet")) {
    if (/hidden/i.test(attribute(attributes, "state") ?? "")) continue;
    const id = attribute(attributes, "\\w+:id") ?? "";
    const xml = await read(targets.get(id) ?? "");
    const rows = xml === null ? [] : readSheet(xml, strings);
    if (rows.length > 0) sheets.push({ name: attribute(attributes, "name") ?? "", rows });
  }
  return sheets;
}
