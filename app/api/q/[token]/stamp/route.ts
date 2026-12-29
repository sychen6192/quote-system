import { jsonError } from "@/lib/auth/http";
import { brandingResponse } from "@/lib/settings/branding-response";
import { findOpenSharedQuote } from "@/services/quote-links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The company seal on a quote's customer page; everywhere else it takes a sign-in. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const quote = await findOpenSharedQuote((await params).token);
  if (!quote) return jsonError("NOT_FOUND", 404);
  return brandingResponse(req, "stamp", { authorized: true });
}
