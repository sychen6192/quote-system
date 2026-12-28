import type { NextRequest } from "next/server";
import { getSignedIn } from "@/lib/auth/guard";
import { createRateLimiter, getClientIp } from "@/lib/server/rate-limit";
import { recordQuoteView } from "@/services/quote-links";

export const dynamic = "force-dynamic";

const limiter = createRateLimiter({ windowMs: 60 * 60_000, max: 60 });

/**
 * The customer's page reports that it was opened. A request of its own rather
 * than part of the page: mail scanners and chat apps fetch links too, but
 * they do not run scripts.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const counts = !(await getSignedIn()) && limiter.check(getClientIp(req.headers)).ok;
    if (counts) await recordQuoteView((await params).token);
  } catch (error) {
    console.error("could not record that a customer opened a quote:", error);
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
