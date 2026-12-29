import { after, type NextRequest } from "next/server";
import { formString, jsonError, readForm, requestLocale, seeOther } from "@/lib/auth/http";
import { browserOrigin, isSameOrigin } from "@/lib/auth/origin";
import { forgotPath, loginPath } from "@/lib/auth/paths";
import { userEmailSchema } from "@/lib/schemas/user";
import { checkAll, createRateLimiter, getClientIp } from "@/lib/server/rate-limit";
import { canResetByEmail, sendResetLink } from "@/services/password-reset";

export const dynamic = "force-dynamic";

// Counted for every address typed, with an account or without: being refused must not tell which.
const perAddress = createRateLimiter({ windowMs: 60 * 60_000, max: 3 });
const perIp = createRateLimiter({ windowMs: 15 * 60_000, max: 10 });
// The client's address can be made up (see login/route.ts).
const overall = createRateLimiter({ windowMs: 60_000, max: 30, maxKeys: 1 });

/** Sends a link for a new password, and answers the same whether there is an account or not. */
export async function POST(req: NextRequest) {
  if (!isSameOrigin(req.headers)) return jsonError("CROSS_ORIGIN", 403);

  const form = await readForm(req);
  const locale = requestLocale(req, formString(form, "locale"));
  if (!(await canResetByEmail())) return seeOther(loginPath(locale));

  const email = userEmailSchema.safeParse(formString(form, "email"));
  if (!email.success) return seeOther(forgotPath(locale, { error: email.error.issues[0].message }));

  const limit = checkAll([
    [perAddress, email.data],
    [perIp, getClientIp(req.headers)],
    [overall, "*"],
  ]);
  if (!limit.ok) {
    const minutes = String(Math.ceil(limit.retryAfterMs / 60_000));
    return seeOther(forgotPath(locale, { error: "throttled", retry: minutes }), {
      "Retry-After": String(Math.ceil(limit.retryAfterMs / 1000)),
    });
  }

  const askedFrom = browserOrigin(req.headers);
  after(() => sendResetLink(email.data, askedFrom, locale));
  return seeOther(forgotPath(locale, { sent: "1" }));
}
