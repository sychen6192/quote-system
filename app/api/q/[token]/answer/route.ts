import { isIP } from "node:net";
import { after, NextResponse, type NextRequest } from "next/server";
import { getSignedIn } from "@/lib/auth/guard";
import { jsonError, readJson } from "@/lib/auth/http";
import { isSameOrigin } from "@/lib/auth/origin";
import { todayInTimeZone } from "@/lib/dates";
import { toFieldErrors } from "@/lib/schemas/quote";
import { MAX_ANSWER_BYTES, quoteAnswerSchema } from "@/lib/schemas/quote-answer";
import { checkAll, createRateLimiter, getClientIp } from "@/lib/server/rate-limit";
import { shareKeyOf } from "@/lib/server/share-token";
import { answerQuote, type AnswerRefusal } from "@/services/quote-links";
import { notifyOfAnswer } from "@/services/answer-mail";
import { getSettings } from "@/services/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const perAddress = createRateLimiter({ windowMs: 60 * 60_000, max: 30 });
const perLink = createRateLimiter({ windowMs: 60 * 60_000, max: 30 });

const MAX_USER_AGENT_LENGTH = 300;

const STATUS: Record<AnswerRefusal, number> = {
  gone: 404,
  draft: 409,
  answered: 409,
  expired: 409,
  changed: 409,
};

/** For the record next to the answer: without a proxy in front, the header can say anything. */
function addressOrNull(ip: string): string | null {
  const plain = ip.replace(/^::ffff:(?=\d+\.)/i, "");
  return isIP(plain) ? plain : null;
}

/** The customer accepts (and signs) or declines. 409 when the quote is no longer the one they saw. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (!isSameOrigin(req.headers)) return jsonError("FORBIDDEN", 403);
  const { token } = await params;
  // Before the body is read: only addresses this install signed get that far.
  if (!shareKeyOf(token)) return jsonError("gone", STATUS.gone);
  const ip = getClientIp(req.headers);
  const limit = checkAll([
    [perAddress, ip],
    [perLink, token],
  ]);
  if (!limit.ok) return jsonError("RATE_LIMITED", 429);

  const parsed = quoteAnswerSchema.safeParse(await readJson(req, MAX_ANSWER_BYTES));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION", fieldErrors: toFieldErrors(parsed.error) },
      { status: 422, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const [settings, staff] = await Promise.all([getSettings(), getSignedIn()]);
    const { quote, refusal } = await answerQuote(token, parsed.data, {
      today: todayInTimeZone(settings.region.timezone),
      ip: addressOrNull(ip),
      userAgent: req.headers.get("user-agent")?.slice(0, MAX_USER_AGENT_LENGTH) ?? null,
      staff,
    });
    if (refusal) return jsonError(refusal, STATUS[refusal]);
    // The customer need not wait for the mail server.
    after(() => notifyOfAnswer(quote));
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("could not take a customer's answer:", error);
    return jsonError("INTERNAL", 500);
  }
}
