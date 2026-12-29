import { printable, printableText } from "@/lib/pdf/printable";

// A font without Thai, emoji and the private use area.
const hasGlyph = (codePoint: number) => !/[\p{Script=Thai}\p{Extended_Pictographic}\p{Co}]/u.test(String.fromCodePoint(codePoint));

describe("printableText", () => {
  it.each([
    ["text the fonts have stays as it is", "報價單 Kovač　NT$1,200（含稅）\n第二行\r\n", "報價單 Kovač　NT$1,200（含稅）\n第二行\r\n"],
    ["others become one replacement character each", "ไทย 📞 02-1234", "��� � 02-1234"],
    ["accents copied from macOS", "Kovac\u030c, cafe\u0301", "Kovač, café"],
    ["cells copied from a spreadsheet", "尺寸\t100\t公分", "尺寸 100 公分"],
    ["nothing is printed for invisible characters", "\uFEFFa\u200Bb\u00ADc\u0007 ☎\uFE0F", "abc �"],
    ["curly quotes in English", "The customers’ “final” drawings, Ms O’Brien’s ‘copy’, 24” 螢幕", "The customers' \"final\" drawings, Ms O'Brien's 'copy', 24\" 螢幕"],
    ["but not in Chinese", "“最终”图纸、‘ABC 公司’", "“最终”图纸、‘ABC 公司’"],
    ["bullets copied from Word or a PDF", "\uF0B7 保固\n\uF0A7 安裝", "• 保固\n• 安裝"],
  ])("%s", (_, text, expected) => {
    expect(printableText(text, hasGlyph)).toBe(expected);
  });
});

describe("printable", () => {
  it("goes through every text of a value and leaves the rest alone", () => {
    const value = { name: "ไ", none: null, items: [{ unit: "ไ", quantity: 1.5, isTaxable: true }], missing: undefined };
    expect(printable(value, hasGlyph)).toEqual({ ...value, name: "�", items: [{ unit: "�", quantity: 1.5, isTaxable: true }] });
  });
});
