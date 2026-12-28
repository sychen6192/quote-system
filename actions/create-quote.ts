"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { customers, quotationItems, quotations } from "@/db/schema";
import {
  DEFAULT_QUOTE_NUMBER_PATTERN,
  allocateQuoteNumber,
  validateQuoteNumberPattern,
} from "@/lib/quote-number";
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

/** The quote that an earlier try with this key saved. */
async function savedBefore(createKey: string): Promise<number | null> {
  const [quote] = await db
    .select({ id: quotations.id })
    .from(quotations)
    .where(eq(quotations.createKey, createKey))
    .limit(1);
  return quote?.id ?? null;
}

/**
 * `key` (32 hex digits, random) stands for one quote: when the answer to a
 * save got lost, saving again with the same key answers with the quote that
 * is there instead of making a second one.
 */
export async function createQuote(data: unknown, key?: unknown): Promise<ActionResult> {
  const { viewer, denied } = await authorize();
  if (denied) return denied;

  const parsed = quoteFormSchema.safeParse(data);
  if (!parsed.success) return validationError(toFieldErrors(parsed.error));

  let pattern = DEFAULT_QUOTE_NUMBER_PATTERN;
  let currency: string;
  try {
    const settings = await getSettings();
    const configured = settings.quote.numberPattern;
    if (validateQuoteNumberPattern(configured).ok) pattern = configured;
    else console.warn(`createQuote: invalid number pattern "${configured}", using default`);
    currency = settings.money.currency;
  } catch (error) {
    console.error("createQuote: could not load settings:", error);
    return internalError("Failed to create quote");
  }

  const values = quoteRecordValues(parsed.data, { currency });
  const createKey = typeof key === "string" && /^[0-9a-f]{32}$/.test(key) ? key : null;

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
            createKey,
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
      if (createKey && pgConstraintName(error)?.includes("create_key")) {
        const id = await savedBefore(createKey).catch(() => null);
        if (id !== null) return { success: true, id };
      }
      console.error("createQuote transaction failed:", error);
      return internalError("Failed to create quote");
    }
  }
  return internalError("Failed to create quote");
}
