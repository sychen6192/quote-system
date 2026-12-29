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

  it("takes a quote on its own for one, which stands for the cell above", () => {
    expect(cells('螺絲\t包\t3\n螺帽\t"\t5\n墊片\t"\t2')).toEqual([["螺絲", "包", "3"], ["螺帽", '"', "5"], ["墊片", '"', "2"]]);
    expect(cells('螺絲\t包\n螺帽\t"\n墊片\t"\n')).toEqual([["螺絲", "包"], ["螺帽", '"'], ["墊片", '"']]);
    expect(cells('螺帽,",5\n1/2" 水管,包,3')).toEqual([["螺帽", '"', "5"], ['1/2" 水管', "包", "3"]]);
    expect(cells('螺絲,"","\n兩行\n",""""')).toEqual([["螺絲", "", "\n兩行\n", '"']]);
    // One in each line, also where that is its first cell, and beside sizes in inches.
    expect(cells('螺絲\tM3\t35\n"\tM4\t38\n"\tM5\t40\n螺帽\tM3\t20\n"\tM4\t22')).toEqual([
      ["螺絲", "M3", "35"], ['"', "M4", "38"], ['"', "M5", "40"], ["螺帽", "M3", "20"], ['"', "M4", "22"],
    ]);
    expect(cells('螺絲,M3,包,35\r\n",M4,",38\r\n",M5,",40')).toEqual([["螺絲", "M3", "包", "35"], ['"', "M4", '"', "38"], ['"', "M5", '"', "40"]]);
    expect(cells('水管\t1/2"\t35\n"\t3/4"\t38\n"\t1"\t40')).toEqual([["水管", '1/2"', "35"], ['"', '3/4"', "38"], ['"', '1"', "40"]]);
    expect(cells('1/2"\t35\t不鏽鋼\n3/4"\t45\t"\n1"\t60\t"')).toEqual([['1/2"', "35", "不鏽鋼"], ['3/4"', "45", '"'], ['1"', "60", '"']]);
    expect(cells('螺絲\t包\t鐵\n螺帽\t包\t"\n墊片\t片\t銅\n"\t個\t鐵')).toEqual([["螺絲", "包", "鐵"], ["螺帽", "包", '"'], ["墊片", "片", "銅"], ['"', "個", "鐵"]]);
    expect(cells('螺絲,包,鐵\n螺帽,包,"\n墊片,片,銅\n",個,鐵')).toEqual([["螺絲", "包", "鐵"], ["螺帽", "包", '"'], ["墊片", "片", "銅"], ['"', "個", "鐵"]]);
    expect(cells('水管,包,1/2"\n彎頭,包,"\n三通,包,1"')).toEqual([["水管", "包", '1/2"'], ["彎頭", "包", '"'], ["三通", "包", '1"']]);
    // A cell of several lines may start or end with an empty one.
    expect(cells('螺絲,說明,35\n螺帽,"\n大, 小\n",20\n墊片,"\n3",15')).toEqual([["螺絲", "說明", "35"], ["螺帽", "\n大, 小\n", "20"], ["墊片", "\n3", "15"]]);
    // A cell that starts with what separates them is one of its own.
    expect(cells('螺絲,35,",黑色"\n螺帽,20,",白色"')).toEqual([["螺絲", "35", ",黑色"], ["螺帽", "20", ",白色"]]);
  });

  it.each([
    ["semicolons", "Name;Preis\nBolzen;1,50", [["Name", "Preis"], ["Bolzen", "1,50"]]],
    ["commas beside semicolons in quotes", '"a;b;c",1\n"d;e",2', [["a;b;c", "1"], ["d;e", "2"]]],
    ["a separator named by Excel", "sep=;\r\nName;Price\r\nBolt, M3;2", [["Name", "Price"], ["Bolt, M3", "2"]]],
    ["old Mac line ends", "Name,Price\rBolt,2", [["Name", "Price"], ["Bolt", "2"]]],
    ["one column", "螺絲\n螺帽", [["螺絲"], ["螺帽"]]],
    ["an empty last cell", "螺絲,", [["螺絲", ""]]],
    ["spaces after commas", 'Item, Description, Price\nBolt, "M3, zinc", "1,200"\nNut, "A" grade, 5', [["Item", " Description", " Price"], ["Bolt", "M3, zinc", "1,200"], ["Nut", ' "A" grade', " 5"]]],
  ])("understands %s", (_, text, expected) => {
    expect(cells(text)).toEqual(expected);
  });

  it("counts rows like the spreadsheet and drops the empty ones", () => {
    expect(parseText("\uFEFF品名\t單價\n\n \t\n螺絲\t3\n\n")).toEqual([
      { row: 1, cells: ["品名", "單價"] },
      { row: 4, cells: ["螺絲", "3"] },
    ]);
  });

  it("remembers that commas may have been in a number", () => {
    expect(parseText("品名,單價\n螺絲,1,200")).toEqual([
      { row: 1, cells: ["品名", "單價"], commas: true },
      { row: 2, cells: ["螺絲", "1", "200"], commas: true },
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

  describe("what the cells show", () => {
    /** The cells of a one-row sheet whose styles have these number formats, in order. */
    const shown = async (cells: [value: number, format: string | number][], workbook = "") => {
      const codes = cells.map(([, format]) => format);
      const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
      const [sheet] = await readXlsx(
        zip({
          "xl/workbook.xml": `<workbook>${workbook}<sheets><sheet name="S" sheetId="1" r:id="r1"/></sheets></workbook>`,
          "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="r1" Target="s.xml"/></Relationships>`,
          "xl/styles.xml": `<styleSheet><numFmts>${codes
            .map((code, i) => (typeof code === "string" ? `<numFmt numFmtId="${200 + i}" formatCode="${escape(code)}"/>` : ""))
            .join("")}</numFmts><cellStyleXfs><xf numFmtId="0"/></cellStyleXfs><cellXfs><xf numFmtId="0"/>${codes
            .map((code, i) => `<xf numFmtId="${typeof code === "number" ? code : 200 + i}"><alignment horizontal="right"/></xf>`)
            .join("")}</cellXfs><dxfs><dxf><numFmt numFmtId="200" formatCode="0.000"/></dxf></dxfs></styleSheet>`,
          "xl/s.xml": `<worksheet><sheetData><row r="1">${cells
            .map(([value], i) => `<c s="${i + 1}"><v>${value}</v></c>`)
            .join("")}</row></sheetData></worksheet>`,
        })
      );
      return sheet.rows[0].cells;
    };

    it("are numbers with the decimals of their format", async () => {
      expect(
        await shown([
          [35.3333333333333, "0.00"], [123.5, "#,##0"], [1.005, "0.00"], [35.5, 0], [1234.5, 4], [0.05, 9], [0.075, "0.0%"],
          [805, "0000"], [2.5, "# ?/?"], [1200000, '#,##0,"千"'], [12, '0"個"'], [35, '0"元/個"'], [1e-7, 0],
        ])
      ).toEqual(["35.33", "124", "1.01", "35.5", "1234.5", "5%", "7.5%", "0805", "2.5", "1200000", "12", "35", "1e-7"]);
    });

    it("have the currency of their format", async () => {
      expect(
        await shown([
          [12.5, "[$US$-409]#,##0.00"], [12.5, '"US$"#,##0.00_);[Red]\\("US$"#,##0.00\\)'], [12.5, "[$USD] #,##0.00"],
          [1200, '#,##0"元"'], [1200, '_-"NT$"* #,##0_-;-"NT$"* #,##0_-;_-"NT$"* "-"_-'], [1200, 6], [9, "[$€-2] #,##0.00"],
          [9, "\\U\\S\\$0.00"], [1200, "[$-404]General"],
        ])
      ).toEqual(["US$12.5", "US$12.5", "USD12.5", "元1200", "NT$1200", "$1200", "€9", "US$9", "1200"]);
    });

    it("are dates where Excel made one of what was typed", async () => {
      expect(
        await shown([[46024, 'm"月"d"日"'], [46024, 14], [46024, "[$-404]e/m/d;@"], [46024, "mmm-yy"], [0.5, "h:mm"], [46024.75, "yyyy/m/d h:mm"]])
      ).toEqual(["1/2", "2026/1/2", "2026/1/2", "2026/1", "0.5", "2026/1/2"]);
      expect(await shown([[44562, 14]], '<workbookPr date1904="1"/>')).toEqual(["2026/1/2"]);
    });

    it("follow the part of the format that is for them", async () => {
      const accounting = '_-"NT$"* #,##0_-;-"NT$"* #,##0_-;_-"NT$"* "-"??_-;_-@_-';
      const request = '#,##0;-#,##0;"面議"';
      const bySize = "[>=1000]#,##0;0.00";
      expect(
        await shown([
          [0, accounting], [350, accounting], [0, request], [350, request], [0, "#,##0"], [0, "0;-0;-"], [0, 41], [0, 44], [350, 44],
          [12.5, bySize], [1234.5, bySize], [35, '"面議"'], [5, "0;@"], [7, "[<5]0.0;[<10]0.00;0"], [12, "[<5]0.0;[<10]0.00;0"],
        ])
      ).toEqual(["NT$ -", "NT$350", "面議", "350", "0", "-", "-", "$-", "$350", "12.5", "1235", "面議", "5", "7", "12"]);
      // Excel has nothing for a number that meets no condition: it stays as it is.
      expect(await shown([[12.5, "[>=1000]#,##0"], [1234.5, "[>=1000]#,##0"]])).toEqual(["12.5", "1235"]);
      // Nothing at all: "#,###" for a zero, or a format that hides what is there.
      expect(await shown([[0, "#,###"], [0.4, "#"], [35, ";;;"], [350, "#,###"]])).toEqual(["", "", "", "350"]);
      // Red or in brackets instead of with a sign, it is still below zero.
      expect(await shown([[-5, "0;[Red]0"], [-1200, "#,##0;(#,##0)"], [-5, '0;"停售"']])).toEqual(["-5", "-1200", "停售"]);
    });

    it("are text the way its format has it", async () => {
      const [sheet] = await readXlsx(
        workbook({
          styles: `<numFmts><numFmt numFmtId="200" formatCode="0;0;0;&quot;型號 &quot;@"/><numFmt numFmtId="201" formatCode=";;;"/></numFmts>
            <cellXfs><xf numFmtId="0"/><xf numFmtId="200"/><xf numFmtId="201"/><xf numFmtId="49"/></cellXfs>`,
          sheet: `<row>${["1", "2", "3"].map((s) => `<c s="${s}" t="inlineStr"><is><t>M3</t></is></c>`).join("")}<c s="3"><v>805</v></c></row>`,
        })
      );
      expect(sheet.rows[0].cells).toEqual(["型號 M3", "", "M3", "805"]);
    });
  });

  it("leaves out what is hidden or struck through, and repeats what is merged", async () => {
    const text = (ref: string, value: string) => `<c r="${ref}" t="inlineStr"><is>${value}</is></c>`;
    const plain = (ref: string, value: string) => text(ref, `<t>${value}</t>`);
    const struck = (old: string, now: string) => `<r><rPr><strike/></rPr><t>${old}</t></r><r><rPr><b/></rPr><t>${now}</t></r>`;
    const [sheet] = await readXlsx(
      zip({
        "xl/workbook.xml": `<workbook><sheets><sheet name="S" sheetId="1" r:id="r1"/></sheets></workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="r1" Target="s.xml"/></Relationships>`,
        "xl/s.xml": `<worksheet><cols><col min="1" max="1" width="9"/><col min="3" max="4" hidden="1"/></cols><sheetData>
          <row r="1">${plain("A1", "品名")}${plain("B1", "規格")}${plain("C1", "成本")}${plain("E1", "單價")}</row>
          <row r="2">${plain("A2", "燈泡")}${plain("B2", "3W")}${plain("C2", "20")}${text("E2", struck("1200", " 990"))}</row>
          <row r="3"><c r="A3"/>${plain("B3", "5W")}${plain("E3", "80")}</row>
          <row r="4" hidden="1">${plain("B4", "2024")}${plain("E4", "60")}</row>
          <row r="5">${plain("B5", "10W")}${text("E5", "<r><rPr><strike/></rPr><t>120</t></r>")}</row>
          <row r="6">${text("B6", '<r><rPr><strike val="0"/></rPr><t>12W</t></r>')}${plain("E6", "130")}</row>
        </sheetData><mergeCells><mergeCell ref="A2:A6"/><mergeCell ref="B1:C1"/></mergeCells></worksheet>`,
      })
    );
    expect(sheet.rows).toEqual([
      { row: 1, cells: ["品名", "規格", "", "", "單價"] },
      { row: 2, cells: ["燈泡", "3W", "", "", " 990"] },
      { row: 3, cells: ["燈泡", "5W", "", "", "80"] },
      { row: 5, cells: ["燈泡", "10W"] },
      { row: 6, cells: ["燈泡", "12W", "", "", "130"] },
    ]);
  });

  it("remembers which numbers are shown in thousands", async () => {
    const [sheet] = await readXlsx(
      workbook({
        styles: `<numFmts><numFmt numFmtId="200" formatCode="#,##0,"/><numFmt numFmtId="201" formatCode="[&gt;=1000]#,##0.0,&quot;K&quot;;0"/></numFmts>
          <cellXfs><xf numFmtId="0"/><xf numFmtId="200"/><xf numFmtId="201"/></cellXfs>`,
        sheet: `<row><c><v>1</v></c><c s="1"><v>1250000</v></c><c s="2"><v>35500</v></c></row>
          <row><c><v>2</v></c><c s="1" t="str"><v>35.5</v></c><c s="2"><v>800</v></c></row>
          <row><c><v>3</v></c><c s="1"/></row>`,
        after: '<mergeCells><mergeCell ref="C1:C1"/><mergeCell ref="B1:B1"/><mergeCell ref="C2:C2"/></mergeCells>',
      })
    );
    expect(sheet.rows).toEqual([
      { row: 1, cells: ["1", "1250000", "35500"], inFull: [1, 2] },
      { row: 2, cells: ["2", "35.5", "800"] },
      { row: 3, cells: ["3"] },
    ]);
  });

  it("leaves out cells whose font is struck through", async () => {
    const [sheet] = await readXlsx(
      workbook({
        styles: `<fonts><font><sz val="12"/></font><font><b/><strike/></font><font><strike val="0"/></font></fonts>
          <cellXfs><xf numFmtId="0" fontId="0"/><xf numFmtId="0" fontId="1"/><xf numFmtId="0" fontId="2"/></cellXfs>`,
        strings: ["螺絲", "停產螺帽", "<r><t>120</t></r><r><rPr><b/></rPr><t> 100</t></r>"],
        sheet: `<row><c t="s"><v>0</v></c><c s="1"><v>40</v></c><c s="2"><v>35</v></c></row>
          <row><c s="1" t="s"><v>1</v></c><c s="1"><v>3</v></c></row>
          <row><c t="s"><v>0</v></c><c s="1" t="s"><v>2</v></c></row>`,
      })
    );
    // The new price in a cell keeps its own font.
    expect(sheet.rows).toEqual([
      { row: 1, cells: ["螺絲", "", "35"] },
      { row: 3, cells: ["螺絲", " 100"] },
    ]);
  });

  it("does not take long over files made to", async () => {
    const started = performance.now();
    // Each of these took from half a minute to forever.
    await expect(readXlsx(workbook({ sheet: `<row>${"<c>".repeat(200_000)}</row>` }))).resolves.toEqual([]);
    await expect(readXlsx(workbook({ sheet: "<c ".repeat(200_000) }))).resolves.toEqual([]);
    await expect(readXlsx(workbook({ strings: ["<rPh>".repeat(200_000)], sheet: "" }))).resolves.toEqual([]);
    await expect(readXlsx(workbook({ sheet: '<row><c r="XFD1"><v>1</v></c></row>'.repeat(20_000) }))).resolves.toEqual([]);
    await expect(readXlsx(workbook({ sheet: '<row><c r="IV1"><v>1</v></c></row>'.repeat(20_000) }))).rejects.toThrow("too large");
    const styles = `<numFmts><numFmt numFmtId="200" formatCode="${"[".repeat(200_000)}"/></numFmts><cellXfs><xf numFmtId="200"/></cellXfs>`;
    await expect(readXlsx(workbook({ styles, sheet: "<row><c><v>1</v></c></row>" }))).resolves.toEqual([]);
    const merged = `<row><c><v>1</v></c></row>${"<row><c r='B1'><v>1</v></c></row>".repeat(5000)}`;
    const [sheet] = await readXlsx(workbook({ sheet: merged, after: '<mergeCell ref="A1:A5001"/>'.repeat(100_000) }));
    expect(sheet.rows[5000].cells).toEqual(["1", "1"]);
    expect(cells(`螺絲${",".repeat(1_000_000)}`)[0].length).toBeLessThanOrEqual(256);
    expect(performance.now() - started).toBeLessThan(10_000);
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

/** A workbook with one sheet of these rows; `strings` are shared, as text or as XML. */
function workbook({ sheet, after = "", styles = "", strings = [] }: { sheet: string; after?: string; styles?: string; strings?: string[] }) {
  return zip({
    "xl/workbook.xml": `<workbook><sheets><sheet name="S" sheetId="1" r:id="r1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="r1" Target="s.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet>${styles}</styleSheet>`,
    "xl/sharedStrings.xml": `<sst>${strings.map((text) => `<si>${text.startsWith("<") ? text : `<t>${text}</t>`}</si>`).join("")}</sst>`,
    "xl/s.xml": `<worksheet><sheetData>${sheet}</sheetData><mergeCells>${after}</mergeCells></worksheet>`,
  });
}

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
