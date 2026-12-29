// The building blocks of the form schemas (quotes, products). Every message is
// a key of the "Validation" namespace. Client-safe.
import { z } from "zod";
import { normalizeDecimalInput } from "@/lib/decimal-input";

export const MAX_PRODUCT_NAME_LENGTH = 200;
export const MAX_PRODUCT_TEXT_LENGTH = 2000;
export const MAX_UNIT_LENGTH = 20;
/** major units */
export const MAX_UNIT_PRICE = 1e12;

// Compares against the shortest decimal rendering instead of scaling: past
// ~5e11, value × 100 is off by more than any fixed tolerance in binary, so
// a price typed with two decimals would be rejected. The tolerance branch
// keeps accepting tiny float noise such as 0.1 + 0.2.
export function hasAtMostDecimals(value: number, decimals: number): boolean {
  if (Number(value.toFixed(decimals)) === value) return true;
  const scaled = value * 10 ** decimals;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

// Accepts what forms produce: numbers (valueAsNumber gives NaN when empty)
// or strings from text inputs with inputMode="decimal".
export const numberInput = z
  .custom<number | string | null | undefined>(
    (v) => v == null || typeof v === "number" || typeof v === "string",
    { error: "invalidNumber" }
  )
  .transform((v): number | undefined => {
    if (v == null) return undefined;
    if (typeof v === "number") return Number.isNaN(v) ? undefined : v;
    const text = normalizeDecimalInput(v);
    return text === "" ? undefined : Number(text);
  });

export const requiredNumber = () =>
  numberInput.pipe(
    z.number({
      error: (issue) => (issue.input === undefined ? "required" : "invalidNumber"),
    })
  );

// .optional() lets the key be absent: since zod 4.4 an object reports a
// missing key as "nonoptional" unless its schema is optional-in, even when
// the schema itself would turn undefined into the default.
export const optionalNumber = () =>
  numberInput.optional().pipe(z.number({ error: "invalidNumber" }).default(0));

// Postgres text cannot hold NUL: reject it here as a field error instead of
// failing the insert with a generic error.
const noNul = (s: string) => !s.includes("\u0000");

export const requiredText = (max: number) =>
  z
    .string({ error: "required" })
    .trim()
    .min(1, "required")
    .max(max, "tooLong")
    .refine(noNul, "invalidText");

export const optionalText = (max: number) =>
  z.string({ error: "invalidText" }).trim().max(max, "tooLong").refine(noNul, "invalidText").optional();
