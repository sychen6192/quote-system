// The price list: shared by its forms and the server actions. Messages are
// keys of the "Validation" namespace; prices are major units here, like the
// money inputs of lib/schemas/quote.
import { z } from "zod";
import { isSupportedCurrency } from "@/lib/currencies";
import {
  MAX_PRODUCT_NAME_LENGTH,
  MAX_PRODUCT_TEXT_LENGTH,
  MAX_UNIT_LENGTH,
  MAX_UNIT_PRICE,
  hasAtMostDecimals,
  numberInput,
  optionalText,
  requiredText,
} from "./fields";

/** Rows one import takes; a longer list goes in several. */
export const MAX_IMPORT_ROWS = 2000;

/** Empty: no fixed price. */
const unitPrice = numberInput
  .optional()
  .transform((value) => value ?? null)
  .pipe(
    z
      .number({ error: "invalidNumber" })
      .refine((value) => value >= 0, "priceNonNegative")
      .refine((value) => value <= MAX_UNIT_PRICE, "tooLarge")
      .refine((value) => hasAtMostDecimals(value, 2), "tooManyDecimals")
      .nullable()
  );

const currency = z
  .string({ error: "invalidCurrency" })
  .trim()
  .toUpperCase()
  .refine(isSupportedCurrency, "invalidCurrency");

export const productSchema = z.object(
  {
    name: requiredText(MAX_PRODUCT_NAME_LENGTH),
    description: optionalText(MAX_PRODUCT_TEXT_LENGTH),
    unit: optionalText(MAX_UNIT_LENGTH),
    unitPrice,
    currency,
    isTaxable: z.boolean({ error: "invalidValue" }).default(true),
  },
  { error: "invalidValue" }
);

/** One line of an imported table. What the table has no column for is left out. */
const importRowSchema = z.object(
  {
    row: z.number({ error: "invalidValue" }).int("invalidValue").positive("invalidValue"),
    name: requiredText(MAX_PRODUCT_NAME_LENGTH),
    description: optionalText(MAX_PRODUCT_TEXT_LENGTH),
    unit: optionalText(MAX_UNIT_LENGTH),
    // Unlike in the form, a price that is not there and an empty one differ.
    unitPrice: unitPrice.optional(),
    currency,
    isTaxable: z.boolean({ error: "invalidValue" }).optional(),
  },
  { error: "invalidValue" }
);

export const productImportSchema = z
  .array(importRowSchema, { error: "invalidValue" })
  .min(1, "required")
  .max(MAX_IMPORT_ROWS, "tooLarge");

/** What the form holds (inputs may still be strings). */
export type ProductFormValues = z.input<typeof productSchema>;
export type ProductData = z.output<typeof productSchema>;
export type ProductImportRow = z.output<typeof importRowSchema>;
