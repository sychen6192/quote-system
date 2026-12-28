import type { NextRequest } from "next/server";
import { jsonError, requestLocale } from "@/lib/auth/http";
import { quotePdfResponse } from "@/lib/pdf/response";
import { createRateLimiter, getClientIp } from "@/lib/server/rate-limit";
import { findOpenSharedQuote } from "@/services/quote-links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Rendering takes a few hundred milliseconds of CPU, and anybody with a link may ask.
const limiter = createRateLimiter({ windowMs: 10 * 60_000, max: 30 });

/** The PDF behind a customer's link. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const query = req.nextUrl.searchParams;
  try {
    const quote = await findOpenSharedQuote(token);
    if (!quote) return jsonError("NOT_FOUND", 404);
    if (!limiter.check(getClientIp(req.headers)).ok) return jsonError("RATE_LIMITED", 429);
    return await quotePdfResponse(quote, {
      lang: requestLocale(req, query.get("lang") ?? ""),
      download: query.get("download") === "1",
    });
  } catch (error) {
    console.error("PDF generation failed for a customer's link:", error);
    return jsonError("INTERNAL", 500);
  }
}
