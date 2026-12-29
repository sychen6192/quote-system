// Where a line may end in a PDF text. react-pdf splits a text at its spaces,
// and again where the script or the font changes ("Wi-Fi基地台" comes as
// "Wi-Fi" and "基地台"), then asks a callback for the parts of each piece. A line
// may end after any part, and gets a "-" there unless the part says
// `hyphen: null`.
// - CJK characters are parts of their own (respecting the basic kinsoku rules
//   for punctuation), as Chinese has no spaces to break at.
// - Latin words are never hyphenated, which would mangle emails, model numbers
//   and quote numbers.
// - A Latin run longer than any real word (a SKU, hash or URL) would be drawn
//   straight past its box, so it may break between any two characters.

const CJK_RE =
  /[⺀-⿿　-〿぀-ヿ㄀-ㇿ㈀-㏿㐀-䶿一-鿿ꥠ-꥿가-힯豈-﫿︰-﹏＀-￯]|[\u{20000}-\u{3134F}]/u;

// A line must not start with these…
const NO_BREAK_BEFORE = new Set(
  Array.from("、。，．：；？！）」』】〕〉》｝］〗〙〛〞”’‐–—～〜・…‥ー々ゝゞヽヾぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ％,.:;?!)]}%/")
);
// …or end with these.
const NO_BREAK_AFTER = new Set(Array.from("（「『【〔〈《｛［〖〘〚〝“‘([{＄￥$"));

export const hasCjk = (text: string) => CJK_RE.test(text);

/** Longer than any dictionary word, shorter than a typical SKU or hash. */
export const LONG_RUN_CHARS = 24;

const canBreakBetween = (before: string, after: string) =>
  !NO_BREAK_BEFORE.has(after) && !NO_BREAK_AFTER.has(before);

/** A long run as single characters. Kinsoku pairs stay together, unless that leaves it too long ("........"). */
function splitLongRun(segment: string): string[] {
  const chars = Array.from(segment);
  if (chars.length <= LONG_RUN_CHARS) return [segment];
  const out: string[] = [];
  let current = chars[0];
  for (let i = 1; i < chars.length; i++) {
    if (canBreakBetween(chars[i - 1], chars[i])) {
      out.push(current);
      current = chars[i];
    } else {
      current += chars[i];
    }
  }
  out.push(current);
  return out.flatMap((part) => (Array.from(part).length > LONG_RUN_CHARS ? Array.from(part) : [part]));
}

/** Break after "-" or "/" when a letter follows (not in "QT-001" or "1/2"). */
function latinUnits(run: string): string[] {
  const units: string[] = [];
  let current = "";
  const chars = Array.from(run);
  chars.forEach((char, i) => {
    current += char;
    const next = chars[i + 1];
    if ((char === "-" || char === "/") && next && /\p{L}/u.test(next) && current.length > 1) {
      units.push(current);
      current = "";
    }
  });
  if (current) units.push(current);
  return units;
}

/**
 * Whether a line may end after a whole piece that another one follows without a
 * space. That is all there is to know here, and the next one may be the rest of
 * a word or number ("10" and "mm", "T" and "恤", "Kova" and "č", which is from
 * another font). So only after a CJK character or closing punctuation.
 */
function mayEndLine(piece: string): boolean {
  const last = Array.from(piece).pop() ?? "";
  return (hasCjk(last) || NO_BREAK_BEFORE.has(last)) && !NO_BREAK_AFTER.has(last);
}

/** `hyphen: "-"` where a line must not end; see PDF_LINE_BREAKS. */
export type PdfTextPart = { string: string; hyphen: "-" | null };

/**
 * Splits a piece of text for react-pdf's hyphenation callback. The parts
 * together are the piece again.
 */
export function pdfTextParts(piece: string): PdfTextPart[] {
  if (!piece) return [];

  const units: string[] = [];
  let latin = "";
  for (const char of Array.from(piece)) {
    if (hasCjk(char)) {
      if (latin) units.push(...latinUnits(latin));
      latin = "";
      units.push(char);
    } else {
      latin += char;
    }
  }
  if (latin) units.push(...latinUnits(latin));

  const parts: string[] = [];
  let segment = units[0];
  for (let i = 1; i < units.length; i++) {
    const prev = units[i - 1];
    const unit = units[i];
    const prevLast = Array.from(prev).pop() ?? "";
    const first = Array.from(unit)[0];
    const breakable =
      (hasCjk(prevLast) || hasCjk(first) || /[-/]$/.test(prev)) && canBreakBetween(prevLast, first);
    if (breakable) {
      parts.push(...splitLongRun(segment));
      segment = unit;
    } else {
      segment += unit;
    }
  }
  parts.push(...splitLongRun(segment));
  return parts.map((string, i) => ({ string, hyphen: i < parts.length - 1 || mayEndLine(piece) ? null : "-" }));
}

/**
 * For every <Text> with content of the user's. The penalty is react-pdf's
 * "never": it takes the places with a hyphen, at 600, when a line fits better.
 */
export const PDF_LINE_BREAKS = { hyphenationCallback: pdfTextParts, hyphenationPenalty: 10_000 };
