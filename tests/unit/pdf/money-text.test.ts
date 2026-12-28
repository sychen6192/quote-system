jest.mock("@react-pdf/renderer", () => ({ Font: {} }));

import { pdfMoneyText } from "@/components/pdf/money-text";
import { COMMON_MONEY_LOCALES } from "@/components/settings/regional";
import { formatTotal, formatUnitPrice } from "@/components/quote-document/format";
import { pdfFontPath } from "@/lib/pdf/fonts";

// Comes with react-pdf, which reads the font with it too.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fontkit = require("fontkit") as {
  openSync(path: string): { hasGlyphForCodePoint(codePoint: number): boolean };
};

describe("pdfMoneyText", () => {
  it("writes the code where the font has no sign for the currency", () => {
    expect(pdfMoneyText("₹1,234.50", "INR")).toBe("INR\u00a01,234.50");
    expect(pdfMoneyText("1.234,50\u00a0฿", "THB")).toBe("1.234,50\u00a0THB");
    expect(pdfMoneyText("US$1,234.50", "USD")).toBe("US$1,234.50");
  });

  it("replaces the narrow space French groups digits with", () => {
    expect(pdfMoneyText("1\u202f234,50\u00a0€", "EUR")).toBe("1\u00a0234,50\u00a0€");
  });

  it.each(["NotoSansTC-Regular.ttf", "NotoSansTC-Bold.ttf"] as const)(
    "leaves nothing %s cannot draw, for any currency in any offered number style",
    (file) => {
      const font = fontkit.openSync(pdfFontPath(file));
      const missing = new Set<string>();
      for (const currencyLocale of COMMON_MONEY_LOCALES) {
        for (const currency of Intl.supportedValuesOf("currency")) {
          const money = { currency, currencyLocale, fractionDigits: 2 };
          const text = [formatTotal(123456789, money), formatUnitPrice(123456789, money)]
            .map((value) => pdfMoneyText(value, currency))
            .join("");
          for (const char of text) {
            if (!font.hasGlyphForCodePoint(char.codePointAt(0)!)) missing.add(`${currency} ${currencyLocale} ${char}`);
          }
        }
      }
      expect([...missing]).toEqual([]);
    }
  );
});
