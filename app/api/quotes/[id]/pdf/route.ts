import type { NextRequest } from "next/server";
import { assertAuthenticated, isUnauthenticatedError } from "@/lib/auth/guard";
import { jsonError, requestLocale } from "@/lib/auth/http";
import { loadQuoteForPdf } from "@/lib/pdf/quote-pdf";
import { quotePdfResponse } from "@/lib/pdf/response";

// react-pdf and the fonts need Node (fs, Buffer); never prerender.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_DB_ID = 2_147_483_647;

/** Digits only and within int4: anything else is a 404, never a 500. */
function parseId(raw: string): number | null {
  if (!/^\d{1,10}$/.test(raw)) return null;
  const id = Number(raw);
  return id >= 1 && id <= MAX_DB_ID ? id : null;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await assertAuthenticated();
  } catch (error) {
    if (isUnauthenticatedError(error)) return jsonError("UNAUTHENTICATED", 401);
    throw error;
  }

  const id = parseId((await params).id);
  if (id === null) return jsonError("NOT_FOUND", 404);
  const query = req.nextUrl.searchParams;

  try {
    const quote = await loadQuoteForPdf(id);
    if (!quote) return jsonError("NOT_FOUND", 404);
    return await quotePdfResponse(quote, {
      lang: requestLocale(req, query.get("lang") ?? ""),
      download: query.get("download") === "1",
    });
  } catch (error) {
    console.error(`PDF generation failed for quote ${id}:`, error);
    return jsonError("INTERNAL", 500);
  }
}
