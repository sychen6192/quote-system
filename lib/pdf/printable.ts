// Text as the PDF can print it. react-pdf takes a character that no font has
// for one of Helvetica's 256, so a Thai name would come out as other letters
// printed over each other, and some signs not at all. Pure.
import { hasCjk } from "./line-break";

type HasGlyph = (codePoint: number) => boolean;

/**
 * For a pair of quotes around `inner`, or a single one. The font has only the
 * wide ones of Chinese, so "the customer’s" would have a gap: "customer’ s".
 */
const straight = (mark: string) => (match: string, inner?: string) =>
  inner === undefined ? mark : hasCjk(inner) ? match : mark + inner + mark;

/** Without control characters, zero-width spaces, direction marks and the like, which some fonts draw as a box. */
export const withoutInvisible = (text: string) =>
  text.replace(/(?![\r\n])[\p{Cc}\p{Default_Ignorable_Code_Point}]/gu, "");

export function printableText(text: string, hasGlyph: HasGlyph): string {
  const spaced = text.replace(/[\t\v\f\x85\u2028\u2029]/g, " "); // tabs: cells copied from a spreadsheet
  return withoutInvisible(spaced)
    .normalize("NFC") // macOS copies "é" as an "e" and an accent
    .replace(/[\uF020-\uF0FF]/g, "•") // the bullets of Word's symbol fonts
    .replace(/“([^“”]*)”|[“”]/g, straight('"'))
    .replace(/‘([^‘’]*)’|[‘’]/g, straight("'"))
    .replace(/[^\x00-\x7F]/gu, (char) => (hasGlyph(char.codePointAt(0)!) ? char : "\uFFFD"));
}

/** `value` with every text in it as the PDF can print it. */
export function printable<T>(value: T, hasGlyph: HasGlyph): T {
  if (typeof value === "string") return printableText(value, hasGlyph) as T;
  if (Array.isArray(value)) return value.map((item) => printable(item, hasGlyph)) as T;
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, printable(item, hasGlyph)])) as T;
}
