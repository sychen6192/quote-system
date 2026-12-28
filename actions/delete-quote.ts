"use server";

import { revalidatePath } from "next/cache";
import { and, eq, notExists } from "drizzle-orm";
import { db } from "@/db";
import { customers, quotationItems, quotations } from "@/db/schema";
import { quoteIdSchema } from "@/lib/schemas/quote";
import { normalizeStatus } from "@/lib/status";
import {
  internalError,
  locked,
  notFound,
  requireAuth,
  validationError,
  type ActionResult,
} from "./types";

/** Deletes a quote for good, unless it is accepted (LOCKED). */
export async function deleteQuote(id: unknown): Promise<ActionResult> {
  const denied = await requireAuth();
  if (denied) return denied;

  const idResult = quoteIdSchema.safeParse(id);
  if (!idResult.success) return validationError({ id: ["invalidId"] });
  const quoteId = idResult.data;

  let outcome: "deleted" | "missing" | "locked";
  try {
    outcome = await db.transaction(async (tx) => {
      const [quote] = await tx
        .select({ status: quotations.status, customerId: quotations.customerId })
        .from(quotations)
        .where(eq(quotations.id, quoteId))
        .for("update");
      if (!quote) return "missing";
      if (normalizeStatus(quote.status) === "accepted") return "locked";

      // Items and events cascade; items are deleted explicitly because
      // push-created legacy databases may lack the cascading FK.
      await tx.delete(quotationItems).where(eq(quotationItems.quotationId, quoteId));
      await tx.delete(quotations).where(eq(quotations.id, quoteId));

      const { customerId } = quote;
      if (customerId !== null) {
        await tx
          .delete(customers)
          .where(
            and(
              eq(customers.id, customerId),
              notExists(
                tx
                  .select({ id: quotations.id })
                  .from(quotations)
                  .where(eq(quotations.customerId, customerId))
              )
            )
          );
      }
      return "deleted";
    });
  } catch (error) {
    console.error("deleteQuote transaction failed:", error);
    return internalError("Failed to delete quote");
  }

  if (outcome === "missing") return notFound(`Quote ${quoteId}`);
  if (outcome === "locked") return locked(quoteId);
  revalidatePath("/[locale]", "layout");
  return { success: true, id: quoteId };
}
