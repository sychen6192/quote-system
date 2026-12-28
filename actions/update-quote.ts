"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { customers, quotationItems, quotations } from "@/db/schema";
import { quoteRecordValues, type QuoteRecordValues } from "@/lib/quote-view";
import { quoteFormSchema, quoteIdSchema, toFieldErrors } from "@/lib/schemas/quote";
import { normalizeStatus } from "@/lib/status";
import { recordQuoteEvent, type DbExecutor } from "@/services/events";
import { getSettings } from "@/services/settings";
import {
  authorize,
  conflict,
  internalError,
  locked,
  notFound,
  validationError,
  type ActionResult,
  type QuoteVersion,
} from "./types";

class QuoteNotFound extends Error {}
class QuoteLocked extends Error {}
class QuoteConflict extends Error {}

/**
 * The version the editor was loaded with: undefined → no check (e.g. "save
 * anyway"), null → a quote never edited since creation, else epoch ms.
 * NaN when malformed.
 */
function expectedVersion(raw: unknown): number | null | undefined {
  if (raw === undefined || raw === null) return raw;
  if (raw instanceof Date) return raw.getTime();
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : NaN;
  if (typeof raw === "string") return Date.parse(raw);
  return NaN;
}

/** Whether the quote says exactly that already: an earlier save went through, but its answer got lost. */
async function alreadySaved(
  tx: DbExecutor,
  quote: typeof quotations.$inferSelect,
  values: QuoteRecordValues
): Promise<boolean> {
  const says = (row: Record<string, unknown> | undefined, written: Record<string, unknown>) =>
    row !== undefined && Object.entries(written).every(([column, value]) => row[column] === value);
  if (quote.customerId === null || !says(quote, values.quote)) return false;
  const [customer] = await tx.select().from(customers).where(eq(customers.id, quote.customerId));
  const items = await tx
    .select()
    .from(quotationItems)
    .where(eq(quotationItems.quotationId, quote.id))
    .orderBy(asc(quotationItems.position), asc(quotationItems.id));
  return (
    says(customer, values.customer) &&
    items.length === values.items.length &&
    values.items.every((item, i) => says(items[i], item))
  );
}

/**
 * Saves an edited quote. Pass the quote's `updatedAt` as loaded by the editor
 * in `expectedUpdatedAt` (a {@link QuoteVersion}): when someone else saved it
 * (or changed its status) in between, nothing is written and the result is
 * CONFLICT, so two open editors cannot silently overwrite each other; see
 * `ConflictFailure` in ./types for what the UI offers then. Without it the check
 * is skipped ("save anyway"). Both sides come from the same drizzle mapping
 * (millisecond precision), so they compare exactly. The type is for callers:
 * a Server Action receives whatever the client sends, so it is checked again.
 *
 * An accepted quote is LOCKED either way: it says what the customer agreed to.
 */
export async function updateQuote(
  id: unknown,
  data: unknown,
  expectedUpdatedAt?: QuoteVersion
): Promise<ActionResult> {
  const { viewer, denied } = await authorize();
  if (denied) return denied;

  const idResult = quoteIdSchema.safeParse(id);
  if (!idResult.success) return validationError({ id: ["invalidId"] });
  const quoteId = idResult.data;

  const expected = expectedVersion(expectedUpdatedAt);
  if (Number.isNaN(expected)) return validationError({ expectedUpdatedAt: ["invalidValue"] });

  const parsed = quoteFormSchema.safeParse(data);
  if (!parsed.success) return validationError(toFieldErrors(parsed.error));

  let configured: string;
  try {
    configured = (await getSettings()).money.currency;
  } catch (error) {
    console.error("updateQuote: could not load settings:", error);
    return internalError("Failed to update quote");
  }

  try {
    await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(quotations).where(eq(quotations.id, quoteId)).for("update");
      if (!existing) throw new QuoteNotFound();
      if (normalizeStatus(existing.status) === "accepted") throw new QuoteLocked();
      const values = quoteRecordValues(parsed.data, { currency: existing.currency || configured });
      if (expected !== undefined && (existing.updatedAt?.getTime() ?? null) !== expected) {
        if (await alreadySaved(tx, existing, values)) return;
        throw new QuoteConflict();
      }

      // The bill-to row is this quote's own snapshot. Legacy rows may lack one
      // or share it with another quote; never edit another quote's snapshot.
      let customerId = existing.customerId;
      if (customerId !== null) {
        const [shared] = await tx
          .select({ n: sql<number>`count(*)`.mapWith(Number) })
          .from(quotations)
          .where(and(eq(quotations.customerId, customerId), ne(quotations.id, quoteId)));
        if ((shared?.n ?? 0) > 0) customerId = null;
      }
      if (customerId === null) {
        const [created] = await tx
          .insert(customers)
          .values(values.customer)
          .returning({ id: customers.id });
        customerId = created.id;
      } else {
        await tx.update(customers).set(values.customer).where(eq(customers.id, customerId));
      }

      await tx
        .update(quotations)
        .set({ ...values.quote, customerId, updatedAt: new Date() })
        .where(eq(quotations.id, quoteId));

      await tx.delete(quotationItems).where(eq(quotationItems.quotationId, quoteId));
      await tx
        .insert(quotationItems)
        .values(values.items.map((item) => ({ ...item, quotationId: quoteId })));

      await recordQuoteEvent(tx, viewer, quoteId, "updated");
    });
  } catch (error) {
    if (error instanceof QuoteNotFound) return notFound(`Quote ${quoteId}`);
    if (error instanceof QuoteLocked) return locked(quoteId);
    if (error instanceof QuoteConflict) return conflict(`Quote ${quoteId} was changed by someone else`);
    console.error("updateQuote transaction failed:", error);
    return internalError("Failed to update quote");
  }

  revalidatePath("/[locale]", "layout");
  return { success: true, id: quoteId };
}
