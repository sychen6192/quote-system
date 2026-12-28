import type { NextRequest } from "next/server";
import { forgetAccounts } from "@/lib/auth/accounts";
import { formString, isHttpsRequest, jsonError, readForm, requestLocale, seeOther } from "@/lib/auth/http";
import { browserOrigin, isSameOrigin } from "@/lib/auth/origin";
import { joinPath } from "@/lib/auth/paths";
import { authSecretSet } from "@/lib/auth/session";
import { signInUser } from "@/lib/auth/sign-in";
import { newPasswordSchema } from "@/lib/schemas/user";
import { hashPassword } from "@/lib/server/password";
import { createRateLimiter, getClientIp } from "@/lib/server/rate-limit";
import { choosePassword, findUserByLink } from "@/services/users";

export const dynamic = "force-dynamic";

// The link itself cannot be guessed; this only bounds the hashing work.
const attemptsPerIp = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 });

/** Uses a one-time link: sets the account's password and signs in. */
export async function POST(req: NextRequest) {
  if (!isSameOrigin(req.headers)) return jsonError("CROSS_ORIGIN", 403);

  const form = await readForm(req);
  const token = formString(form, "token");
  const locale = requestLocale(req, formString(form, "locale"));
  const back = (error: string) => seeOther(`${joinPath(locale, token)}?error=${error}`);

  if (!(await findUserByLink(token))) return back("expired");
  if (!authSecretSet()) return back("config");
  const password = newPasswordSchema.safeParse(formString(form, "password"));
  if (!password.success) return back(password.error.issues[0].message);
  if (!attemptsPerIp.check(getClientIp(req.headers)).ok) return back("throttled");

  const user = await choosePassword(token, await hashPassword(password.data), browserOrigin(req.headers));
  if (!user) return back("expired");
  forgetAccounts();

  const res = seeOther(`/${locale}`);
  await signInUser(res.cookies, user, isHttpsRequest(req));
  return res;
}
