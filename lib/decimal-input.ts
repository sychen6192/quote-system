// Numbers as people type them into a text field. The form, its totals and
// preview, the checks before saving and stored drafts all read them this way.

const FULL_WIDTH_DIGIT = /[０-９]/g;
const GROUPED = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/;

/**
 * What people actually type into a number field → a plain decimal string:
 * full-width digits and punctuation from a CJK IME, grouping commas, and a
 * lone decimal comma. Anything else is returned trimmed, for the schema to
 * reject.
 */
export function normalizeDecimalInput(value: string): string {
  let text = value
    .replace(FULL_WIDTH_DIGIT, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, ".")
    .replace(/，/g, ",")
    .replace(/[－−]/g, "-")
    .replace(/[\s　]/g, "");
  if (GROUPED.test(text)) text = text.replace(/,/g, "");
  else if (/^-?\d+,\d+$/.test(text)) text = text.replace(",", ".");
  return text;
}

/** NaN when empty or not a number. */
export function toNumberOrNaN(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return NaN;
  const text = normalizeDecimalInput(value);
  return text === "" ? NaN : Number(text);
}

/** Live-preview leniency: anything unusable counts as 0. */
export function lenientNumber(value: unknown): number {
  const n = toNumberOrNaN(value);
  return Number.isFinite(n) ? n : 0;
}
