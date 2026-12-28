import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import {
  UnreadableWorkbookError,
  decodeText,
  isLegacyWorkbook,
  isText,
  isXlsx,
  parseText,
  readXlsx,
} from "@/lib/spreadsheet";

const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, "fixtures/price-lists", name)));
const cells = (text: string) => parseText(text).map((row) => row.cells);

describe("decodeText", () => {
  it("reads the Big5 that Excel writes on a Taiwanese Windows", () => {
    const text = decodeText(fixture("big5.csv"));
    expect(cells(text)).toEqual([
      ["品名", "說明", "單位", "單價"],
      ["螺絲", "M3, 不鏽鋼", "包", "1,200"],
      ["功夫茶具", "許蓋", "組", "350"],
    ]);
  });

  it("reads UTF-8 with and without a byte order mark, and UTF-16", () => {
    const utf8 = new TextEncoder().encode("品名,單價");
    expect(decodeText(utf8)).toBe("品名,單價");
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]))).toBe("品名,單價");
    expect(decodeText(new Uint8Array(Buffer.from("\uFEFF品名\t單價", "utf16le")))).toBe("品名\t單價");
    expect(decodeText(new Uint8Array(Buffer.from("\uFEFF品名\t單價", "utf16le").swap16()))).toBe("品名\t單價");
  });

  it("can fall back to the Western code page", () => {
    expect(decodeText(new Uint8Array([0x43, 0x61, 0x66, 0xe9]), "windows-1252")).toBe("Café");
  });
});

it("tells text from other files", () => {
  expect(isText(fixture("big5.csv"))).toBe(true);
  expect(isText(new Uint8Array(Buffer.from("\uFEFF品名", "utf16le")))).toBe(true);
  expect(isText(new Uint8Array())).toBe(true);
  expect(isText(new TextEncoder().encode("%PDF-1.7\n"))).toBe(false);
  expect(isText(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]))).toBe(false);
});

describe("parseText", () => {
  it("reads cells copied out of a spreadsheet", () => {
    expect(cells("軸承\t6204, 2RS\t個\t120\r\n螺絲\t\t包\t35.5\r\n")).toEqual([
      ["軸承", "6204, 2RS", "個", "120"],
      ["螺絲", "", "包", "35.5"],
    ]);
  });

  it("reads quoted cells with separators, quotes and line breaks in them", () => {
    expect(cells('名稱,說明\r\n"螺絲, 不鏽鋼","一行\r\n""兩""行"\r\n')).toEqual([
      ["名稱", "說明"],
      ["螺絲, 不鏽鋼", '一行\n"兩"行'],
    ]);
  });

  it("leaves quotes alone that are part of the text, as spreadsheets copy them", () => {
    expect(cells('1/2" 水管\t100')).toEqual([['1/2" 水管', "100"]]);
    expect(cells('"A" 級鋼板\t100\n"沒有結尾\t200')).toEqual([
      ['"A" 級鋼板', "100"],
      ['"沒有結尾', "200"],
    ]);
  });

  it.each([
    ["semicolons", "Name;Preis\nBolzen;1,50", [["Name", "Preis"], ["Bolzen", "1,50"]]],
    ["commas beside semicolons in quotes", '"a;b;c",1\n"d;e",2', [["a;b;c", "1"], ["d;e", "2"]]],
    ["a separator named by Excel", "sep=;\r\nName;Price\r\nBolt, M3;2", [["Name", "Price"], ["Bolt, M3", "2"]]],
    ["old Mac line ends", "Name,Price\rBolt,2", [["Name", "Price"], ["Bolt", "2"]]],
    ["one column", "螺絲\n螺帽", [["螺絲"], ["螺帽"]]],
    ["an empty last cell", "螺絲,", [["螺絲", ""]]],
  ])("understands %s", (_, text, expected) => {
    expect(cells(text)).toEqual(expected);
  });

  it("counts rows like the spreadsheet and drops the empty ones", () => {
    expect(parseText("\uFEFF品名,單價\n\n ,\n螺絲,3\n\n")).toEqual([
      { row: 1, cells: ["品名", "單價"] },
      { row: 4, cells: ["螺絲", "3"] },
    ]);
    expect(parseText("")).toEqual([]);
    expect(parseText("\n \n")).toEqual([]);
  });
});

describe("readXlsx", () => {
  it("reads a workbook as Excel writes it: text, numbers, yes and no, no hidden or empty sheets", async () => {
    const bytes = fixture("excel.xlsx");
    expect(isXlsx(bytes)).toBe(true);
    expect(await readXlsx(bytes)).toEqual([
      {
        name: "價目表",
        rows: [
          { row: 1, cells: ["宏達五金 2026 價目表"] },
          { row: 3, cells: ["品名", "規格", "單位", "單價（未稅）", "應稅"] },
          { row: 4, cells: ["滾珠軸承", "6204-2RS", "個", "120", "TRUE"] },
          { row: 5, cells: ["不鏽鋼螺絲 & 螺帽", 'M3×10 <1/2">', "包", "0.3", "FALSE"] },
          { row: 7, cells: ["安裝工資", "含運送\n第二行", "式", "1234.56"] },
          { row: 9, cells: ["1001", "", "", "#N/A"] },
        ],
      },
    ]);
  });

  it("reads text written into the cells, and every sheet with something in it", async () => {
    expect(await readXlsx(fixture("inline.xlsx"))).toEqual([
      { name: "Tools", rows: [{ row: 1, cells: ["Item", "Price"] }, { row: 2, cells: ["Drill", "99.5"] }] },
      { name: "Parts", rows: [{ row: 1, cells: ["Item", "Price"] }, { row: 2, cells: ["Bit", "3"] }] },
    ]);
  });

  it("reads what LibreOffice and other programs write", async () => {
    const [sheet] = await readXlsx(fixture("libreoffice.xlsx"));
    expect(sheet.rows.map(({ cells }) => cells)).toEqual([
      ["品名", "規格", "單位", "單價"],
      ["軸承", "6204", "個", "120"],
      ["螺絲 & 螺帽", "M3", "包", "35.5"],
    ]);
    expect((await readXlsx(fixture("openpyxl.xlsx")))[0].rows).toEqual([
      { row: 1, cells: ["Name", "Unit price"] },
      { row: 2, cells: ["Bolt", "1.5"] },
      { row: 4, cells: ["Nut", "2"] },
    ]);
  });

  it("does not take other files for one", async () => {
    expect(isXlsx(fixture("big5.csv"))).toBe(false);
    expect(isLegacyWorkbook(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1]))).toBe(true);
    await expect(readXlsx(new Uint8Array())).rejects.toThrow(UnreadableWorkbookError);
    await expect(readXlsx(new TextEncoder().encode("PK\u0003\u0004 but not a zip"))).rejects.toThrow(
      UnreadableWorkbookError
    );
    await expect(readXlsx(zip({ "word/document.xml": "<w:document/>" }))).rejects.toThrow("no workbook");
  });

  it("reports a damaged file", async () => {
    const bytes = fixture("excel.xlsx");
    const data = Buffer.from(bytes).indexOf("xl/workbook.xml") + "xl/workbook.xml".length;
    bytes.fill(0xff, data, data + 40);
    await expect(readXlsx(bytes)).rejects.toThrow(UnreadableWorkbookError);
  });

  it("stops at an archive that unpacks to more than a price list can be", async () => {
    const bomb = zip({ "xl/workbook.xml": `<workbook>${" ".repeat(70 * 1024 * 1024)}</workbook>` });
    expect(bomb.length).toBeLessThan(200_000);
    await expect(readXlsx(bomb)).rejects.toThrow("too large");
  });

  it("copes with prefixes, odd references and characters written as escapes", async () => {
    const sheet = `<x:worksheet><x:sheetData>
      <x:row><x:c t="inlineStr"><x:is><x:t>品名</x:t><x:rPh sb="0"><x:t>ㄆㄧㄣ</x:t></x:rPh></x:is></x:c><x:c t='str'><x:v>單價</x:v></x:c></x:row>
      <x:row r="4"/><x:row><x:c t="s"><x:v>7</x:v></x:c><x:c r="C5" t="inlineStr"><x:is><x:t>a_x0009_b&#38;&#x43;</x:t></x:is></x:c></x:row>
      <x:row r="6"><x:c r="99"><x:v>1</x:v></x:c></x:row>
    </x:sheetData></x:worksheet>`;
    const sheets = await readXlsx(
      zip({
        "xl/workbook.xml": `<x:workbook><x:sheets><x:sheet name="A &amp; B" sheetId="1" rel:id="r1"/></x:sheets></x:workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Target="/xl/s.xml" Id="r1"/></Relationships>`,
        "xl/s.xml": sheet,
      })
    );
    expect(sheets).toEqual([
      { name: "A & B", rows: [{ row: 1, cells: ["品名", "單價"] }, { row: 5, cells: ["", "", "a\tb&C"] }] },
    ]);
  });
});

/** A minimal zip archive of deflated files. */
function zip(files: Record<string, string>): Uint8Array {
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(Buffer.byteLength(name), 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(Buffer.byteLength(name), 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    directory.push(entry, Buffer.from(name));
    offset += 30 + Buffer.byteLength(name) + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, ...directory, end]));
}
