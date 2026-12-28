"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { quotations } from "@/db/schema";
import { quoteIdSchema } from "@/lib/schemas/quote";
import { canTransition, isQuoteStatus, normalizeStatus, type QuoteStatus } from "@/lib/status";
import { recordQuoteEvent } from "@/services/events";
import { signerOf, withdrawAnswer } from "@/services/quote-links";
import {
  authorize,
  conflict,
  internalError,
  notFound,
  validationError,
  type ActionResult,
} from "./types";

class QuoteNotFound extends Error {}
class StatusChanged extends Error {}
class QuoteSigned extends Error {
  constructor(readonly signer: string) {
    super("The customer has signed");
  }
}

/**
 * Manual status change. → sent stamps sentAt; → accepted/rejected stamps
 * decidedAt; back to draft/sent clears decidedAt. Whatever the customer
 * answered online no longer stands, so what they accepted there is only left
 * behind with `voidSignature` (else SIGNED, with who signed). `from` is the
 * status the user saw: if it is another one by now (the customer declined, a
 * colleague was faster), nothing changes and the answer is CONFLICT. Setting
 * the current status again is a successful no-op (double clicks).
 */
export async function setQuoteStatus(
  id: unknown,
  status: unknown,
  options?: { from?: QuoteStatus; voidSignature?: boolean }
): Promise<ActionResult> {
  const { viewer, denied } = await authorize();
  if (denied) return denied;

  const idResult = quoteIdSchema.safeParse(id);
  const fieldErrors: Record<string, string[]> = {};
  if (!idResult.success) fieldErrors.id = ["invalidId"];
  if (!isQuoteStatus(status)) fieldErrors.status = ["invalidStatus"];
  const seen: unknown = options?.from;
  if (seen !== undefined && !isQuoteStatus(seen)) return validationError({ ...fieldErrors, from: ["invalidStatus"] });
  if (!idResult.success || !isQuoteStatus(status)) return validationError(fieldErrors);
  const quoteId = idResult.data;
  const to: QuoteStatus = status;
  const voidSignature = options?.voidSignature === true;

  try {
    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ status: quotations.status })
        .from(quotations)
        .where(eq(quotations.id, quoteId))
        .for("update");
      if (!existing) throw new QuoteNotFound();

      const from = normalizeStatus(existing.status);
      if (!canTransition(from, to)) return;
      if (from === "accepted" && !voidSignature) {
        const signer = await signerOf(tx, quoteId);
        if (signer !== null) throw new QuoteSigned(signer);
      }
      if (seen !== undefined && seen !== from) throw new StatusChanged(`Quote ${quoteId} is ${from}, not ${seen}`);

      const now = new Date();
      await tx
        .update(quotations)
        .set({
          status: to,
          updatedAt: now,
          ...(to === "sent" ? { sentAt: now } : {}),
          decidedAt: to === "accepted" || to === "rejected" ? now : null,
        })
        .where(eq(quotations.id, quoteId));
      await recordQuoteEvent(tx, viewer, quoteId, "status_changed", { from, to });
      await withdrawAnswer(tx, quoteId);
    });
  } catch (error) {
    if (error instanceof QuoteNotFound) return notFound(`Quote ${quoteId}`);
    if (error instanceof QuoteSigned) {
      const { message, signer } = error;
      return { success: false, code: "SIGNED", message, signer };
    }
    if (error instanceof StatusChanged) {
      revalidatePath("/[locale]", "layout");
      return conflict(error.message);
    }
    console.error("setQuoteStatus failed:", error);
    return internalError("Failed to change quote status");
  }

  // Also without a change: the page that asked did not know the status yet.
  revalidatePath("/[locale]", "layout");
  return { success: true, id: quoteId };
}
