jest.mock("@react-pdf/renderer", () => ({
  Font: { register: jest.fn(), registerHyphenationCallback: jest.fn() },
}));

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { Font } from "@react-pdf/renderer";
import { formatTotal, formatUnitPrice } from "@/components/quote-document/format";
import { COMMON_MONEY_LOCALES } from "@/components/settings/regional";
import { PDF_FONTS, pdfFontPath, registerPdfFonts } from "@/lib/pdf/fonts";
import { pdfTextParts } from "@/lib/pdf/line-break";
import { printableText } from "@/lib/pdf/printable";

const REGISTERED = Symbol.for("quote-system.pdf-fonts");
const FAMILIES = Object.keys(PDF_FONTS).length;

beforeEach(() => {
  delete (globalThis as { [REGISTERED]?: unknown })[REGISTERED];
});

describe("registerPdfFonts", () => {
  it("registers every family with its Regular (400) and Bold (700) from assets/fonts", () => {
    registerPdfFonts();
    expect(Font.register).toHaveBeenCalledTimes(FAMILIES);
    expect(Font.register).toHaveBeenNthCalledWith(1, {
      family: "Noto Sans TC",
      fonts: [
        { src: path.join(process.cwd(), "assets", "fonts", "NotoSansTC-Regular.ttf"), fontWeight: 400 },
        { src: path.join(process.cwd(), "assets", "fonts", "NotoSansTC-Bold.ttf"), fontWeight: 700 },
      ],
    });
  });

  it("installs the CJK-safe line-break callback", () => {
    registerPdfFonts();
    expect(Font.registerHyphenationCallback).toHaveBeenCalledWith(pdfTextParts);
  });

  it("is idempotent", () => {
    registerPdfFonts();
    registerPdfFonts();
    registerPdfFonts();
    expect(Font.register).toHaveBeenCalledTimes(FAMILIES);
    expect(Font.registerHyphenationCallback).toHaveBeenCalledTimes(1);
  });

  it("registers again with another copy of react-pdf (one registry per Font)", () => {
    registerPdfFonts();
    jest.resetModules();
    jest.doMock("@react-pdf/renderer", () => ({
      Font: { register: jest.fn(), registerHyphenationCallback: jest.fn() },
    }));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const other = require("@react-pdf/renderer") as typeof import("@react-pdf/renderer");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fonts = require("@/lib/pdf/fonts") as typeof import("@/lib/pdf/fonts");
    expect(other.Font).not.toBe(Font);
    fonts.registerPdfFonts();
    fonts.registerPdfFonts();
    expect(other.Font.register).toHaveBeenCalledTimes(FAMILIES);
    expect(other.Font.registerHyphenationCallback).toHaveBeenCalledTimes(1);
    expect(Font.register).toHaveBeenCalledTimes(FAMILIES);
  });

  it.each(Object.values(PDF_FONTS).flat())("ships %s outside public/", (file) => {
    expect(fs.statSync(pdfFontPath(file)).size).toBeGreaterThan(1_000_000);
    expect(fs.existsSync(path.join(process.cwd(), "public", "fonts", file))).toBe(false);
  });
});

describe.each([
  ["Regular", 0],
  ["Bold", 1],
] as const)("the %s fonts", (_, weight) => {
  const files = Object.values(PDF_FONTS).map((fonts) => pdfFontPath(fonts[weight] ?? fonts[0]));

  /** The characters of `text` none of them can draw, by the library react-pdf reads them with. */
  const notDrawn = (text: string): string[] => {
    const script = path.join(__dirname, "fixtures/not-drawn.mjs");
    const input = printableText(text, () => true); // the one of two forms that is printed
    return JSON.parse(execFileSync(process.execPath, [script, ...files], { input, encoding: "utf8" }));
  };

  /** Every letter and digit of a national standard, two bytes each, the second from `from`. */
  const characterSet = (encoding: string, from: number) => {
    const decoder = new TextDecoder(encoding);
    let characters = "";
    for (let first = Math.max(from, 0x81); first <= 0xfe; first++) {
      for (let second = from; second <= 0xfe; second++) characters += decoder.decode(Uint8Array.of(first, second));
    }
    return characters.replace(/[^\p{L}\p{N}]/gu, "");
  };
  const range = (from: number, to: number) => String.fromCodePoint(...Array.from({ length: to - from }, (_unused, i) => from + i));

  it.each([
    ["traditional Chinese", characterSet("big5", 0x40)],
    ["simplified Chinese", characterSet("gb18030", 0x40)],
    ["Japanese", characterSet("euc-jp", 0xa1)],
    ["everyday Korean", characterSet("euc-kr", 0xa1)],
    ["the languages of Europe", range(0xa1, 0x180) + "ȘșȚțẞ" + range(0x391, 0x3a2) + range(0x3a3, 0x3cf) + range(0x400, 0x460) + "ҐґҚқҰұ"],
    ["Vietnamese", range(0x1ea0, 0x1efa) + "ĂăĐđĨĩŨũƠơƯư"],
    ["what people type in a quote", "☐☑☒✓✔✗✘⌀ØφΩµ±×÷≤≥≈√∞°′″‰→←↑↓⇒➜➤►▶•‣●○■□▲△◆◇★☆※①②③❶❷❸㎡㎏℃№™®©½¼¾²³₂☎✆✉⚠♻📞📧📍✅❌⭐👍🔧💡🚚"],
  ])("draw %s", (_language, text) => {
    expect(notDrawn(text)).toEqual([]);
  });

  it("draw every currency in any offered number style", () => {
    const amounts = COMMON_MONEY_LOCALES.flatMap((currencyLocale) =>
      Intl.supportedValuesOf("currency").map((currency) => {
        const money = { currency, currencyLocale, fractionDigits: 2 };
        return { text: formatTotal(123456789, money) + formatUnitPrice(123456789, money), from: `${currency} ${currencyLocale}` };
      })
    );
    const missing = notDrawn(amounts.map(({ text }) => text).join(""));
    expect(missing.map((char) => `${amounts.find(({ text }) => text.includes(char))?.from} ${char}`)).toEqual([]);
  });

  it("have no Thai, so the checks above can fail", () => {
    expect(notDrawn("報價ไทย")).toEqual(["ไ", "ท", "ย"]);
  });
});
