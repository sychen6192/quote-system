"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { customers, quotationItems, quotations } from "@/db/schema";
import {
  DEFAULT_QUOTE_NUMBER_PATTERN,
  allocateQuoteNumber,
  validateQuoteNumberPattern,
} from "@/lib/quote-number";
import { minorUnitStep } from "@/lib/money";
import { quoteRecordValues } from "@/lib/quote-view";
import { quoteFormSchema, toFieldErrors } from "@/lib/schemas/quote";
import { recordQuoteEvent } from "@/services/events";
import { getSettings } from "@/services/settings";
import {
  authorize,
  internalError,
  pgConstraintName,
  pgErrorCode,
  validationError,
  type ActionResult,
} from "./types";

const MAX_ATTEMPTS = 3;

/** Another transaction took the same number between our check and insert. */
function isNumberCollision(error: unknown): boolean {
  if (pgErrorCode(error) !== "23505") return false;
  const constraint = pgConstraintName(error);
  return !constraint || constraint.includes("quotation_number");
}

export async function createQuote(data: unknown): Promise<ActionResult> {
  const { viewer, denied } = await authorize();
  if (denied) return denied;

  const parsed = quoteFormSchema.safeParse(data);
  if (!parsed.success) return validationError(toFieldErrors(parsed.error));

  let pattern = DEFAULT_QUOTE_NUMBER_PATTERN;
  let step: number;
  try {
    const settings = await getSettings();
    const configured = settings.quote.numberPattern;
    if (validateQuoteNumberPattern(configured).ok) pattern = configured;
    else console.warn(`createQuote: invalid number pattern "${configured}", using default`);
    step = minorUnitStep(settings.money.fractionDigits);
  } catch (error) {
    console.error("createQuote: could not load settings:", error);
    return internalError("Failed to create quote");
  }

  // Stored totals are whole displayed units (e.g. NT$), like the document.
  const values = quoteRecordValues(parsed.data, { minorUnitStep: step });

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const id = await db.transaction(async (tx) => {
        const [customer] = await tx
          .insert(customers)
          .values(values.customer)
          .returning({ id: customers.id });

        const quotationNumber = await allocateQuoteNumber(tx, {
          pattern,
          issuedDate: values.quote.issuedDate,
        });

        const [quote] = await tx
          .insert(quotations)
          .values({
            ...values.quote,
            quotationNumber,
            customerId: customer.id,
            status: "draft",
          })
          .returning({ id: quotations.id });

        await tx
          .insert(quotationItems)
          .values(values.items.map((item) => ({ ...item, quotationId: quote.id })));

        await recordQuoteEvent(tx, viewer, quote.id, "created", { quotationNumber });
        return quote.id;
      });

      revalidatePath("/[locale]", "layout");
      return { success: true, id };
    } catch (error) {
      if (isNumberCollision(error) && attempt < MAX_ATTEMPTS) continue;
      console.error("createQuote transaction failed:", error);
      return internalError("Failed to create quote");
    }
  }
  return internalError("Failed to create quote");
}
