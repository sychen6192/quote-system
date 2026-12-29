// Contract: idempotent; call before rendering any react-pdf document.
import "server-only";
import * as path from "node:path";
import { Font } from "@react-pdf/renderer";
import { pdfTextParts } from "./line-break";

/**
 * Regular and bold of each font family. Each one draws the characters that
 * those before it lack; scripts/pdf-fonts.py builds the last two.
 */
export const PDF_FONTS = {
  "Noto Sans TC": ["NotoSansTC-Regular.ttf", "NotoSansTC-Bold.ttf"],
  "PDF Supplement": ["Supplement-Regular.ttf", "Supplement-Bold.ttf"],
  "PDF Symbols": ["Symbols-Regular.ttf"],
} as const;
export const PDF_FONT_FAMILIES = Object.keys(PDF_FONTS);

/** Outside public/ so the 21 MB of TTFs are not web-served; traced via next.config. */
export function pdfFontPath(file: (typeof PDF_FONTS)[keyof typeof PDF_FONTS][number]): string {
  return path.join(process.cwd(), "assets", "fonts", file);
}

// Remembered per Font registry, not per module: routes and actions bundle
// this module separately but share one react-pdf (a server external
// package), where registering twice would add duplicate sources; and should
// react-pdf ever be bundled per route, each copy still gets its fonts.
const REGISTERED = Symbol.for("quote-system.pdf-fonts");

export function registerPdfFonts(): void {
  const g = globalThis as { [REGISTERED]?: WeakSet<object> };
  const registered = (g[REGISTERED] ??= new WeakSet());
  if (registered.has(Font)) return;
  for (const [family, files] of Object.entries(PDF_FONTS)) {
    // Without a bold one every fontWeight: "bold" silently renders as Regular.
    Font.register({ family, fonts: files.map((file, i) => ({ src: pdfFontPath(file), fontWeight: i ? 700 : 400 })) });
  }
  Font.registerHyphenationCallback(pdfTextParts);
  registered.add(Font);
}

/** Whether any of the fonts draws a character. Call registerPdfFonts() first. */
export async function loadPdfGlyphs(): Promise<(codePoint: number) => boolean> {
  const fonts = await Promise.all(
    PDF_FONT_FAMILIES.map(async (fontFamily) => {
      await Font.load({ fontFamily });
      return Font.getFont({ fontFamily }).data;
    })
  );
  return (codePoint) => fonts.some((font) => font?.hasGlyphForCodePoint(codePoint));
}
