"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { DEFAULT_LOCALE } from "@/i18n/locales";
import { requestOrigin } from "@/lib/auth/http";
import { isAppLocale } from "@/lib/auth/paths";
import { quoteIdSchema } from "@/lib/schemas/quote";
import { customerLink, sharingOrigin } from "@/lib/server/customer-link";
import { isQuoteStatus, type QuoteStatus } from "@/lib/status";
import { StatusChanged, ensureQuoteLink, removeQuoteLink } from "@/services/quote-links";
import { getSettings } from "@/services/settings";
import { authorize, conflict, internalError, notFound, validationError, type ActionFailure } from "./types";

export type QuoteLinkResult =
  | { success: true; url: string }
  | ActionFailure
  | { success: false; code: "SHARING_OFF"; message: string };

/**
 * The address of the quote's customer page, made on first use. A draft or a
 * declined quote becomes sent, unless the page showed another status (`from`):
 * then the answer is CONFLICT, like for a change of the status by hand.
 */
export async function createQuoteLink(id: unknown, locale: unknown, from?: QuoteStatus): Promise<QuoteLinkResult> {
  const { viewer, denied } = await authorize();
  if (denied) return denied;
  const idResult = quoteIdSchema.safeParse(id);
  if (!idResult.success) return validationError({ id: ["invalidId"] });
  const seen: unknown = from;
  if (seen !== undefined && !isQuoteStatus(seen)) return validationError({ from: ["invalidStatus"] });

  try {
    const requestHeaders = await headers();
    const origin = await sharingOrigin(await getSettings(), requestHeaders);
    if (!origin) return { success: false, code: "SHARING_OFF", message: "Links need sign-in and AUTH_SECRET" };
    const key = await ensureQuoteLink(viewer, idResult.data, {
      markSent: true,
      seen,
      origin: requestOrigin(requestHeaders),
    });
    if (!key) return notFound(`Quote ${idResult.data}`);
    revalidatePath("/[locale]", "layout");
    return { success: true, url: customerLink(origin, isAppLocale(locale) ? locale : DEFAULT_LOCALE, key) };
  } catch (error) {
    if (error instanceof StatusChanged) {
      revalidatePath("/[locale]", "layout");
      return conflict(error.message);
    }
    console.error("createQuoteLink failed:", error);
    return internalError("Failed to create the link");
  }
}

/** The address stops working for good. */
export async function deleteQuoteLink(id: unknown): Promise<{ success: true } | ActionFailure> {
  const { viewer, denied } = await authorize();
  if (denied) return denied;
  const idResult = quoteIdSchema.safeParse(id);
  if (!idResult.success) return validationError({ id: ["invalidId"] });

  try {
    await removeQuoteLink(viewer, idResult.data);
  } catch (error) {
    console.error("deleteQuoteLink failed:", error);
    return internalError("Failed to remove the link");
  }
  revalidatePath("/[locale]", "layout");
  return { success: true };
}
