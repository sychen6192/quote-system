import type { NextRequest, NextResponse } from "next/server";
import { authMode, normalizeEmail } from "@/lib/auth/accounts";
import { formString, isHttpsRequest, readForm, requestLocale, seeOther } from "@/lib/auth/http";
import { browserOrigin, isSameOrigin } from "@/lib/auth/origin";
import { safeNextPath } from "@/lib/auth/paths";
import {
  DEVICE_COOKIE,
  SESSION_COOKIE,
  authSecretSet,
  createDeviceToken,
  createSessionToken,
  deviceCookieOptions,
  passwordMatches,
  readUserDeviceToken,
  sessionCookieOptions,
  verifyDeviceToken,
} from "@/lib/auth/session";
import { signInUser } from "@/lib/auth/sign-in";
import { verifyPassword } from "@/lib/server/password";
import { checkAll, createRateLimiter, getClientIp, type RateLimiter } from "@/lib/server/rate-limit";
import { findUserForSignIn, recordSignIn } from "@/services/users";

export const dynamic = "force-dynamic";

const MAX_PASSWORD_LENGTH = 1024;
const MAX_EMAIL_LENGTH = 254;

// Every attempt is counted before the password check (checkAll is
// synchronous, so a burst of concurrent guesses cannot all pass it); a
// successful sign-in then clears or refunds what it was counted for, so every
// limit below means failures.
//
// A browser that has signed in before carries a signed device cookie and is
// limited on its own (5 consecutive failures per 15 min), never by address or
// the shared caps: those can be filled by anyone, the device cookie cannot be
// minted without the password (OWASP's device-cookie lockout defence). With
// accounts the cookie only counts for the account that signed in with it.
const attemptsPerDevice = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 });
// Unknown browsers: 5 consecutive failures per address per 15 min...
const attemptsPerIp = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 });
// ...and 10 per account, from wherever they come...
const attemptsPerAccount = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
// ...but the address comes from X-Forwarded-For, which a client talking to
// the app directly can rotate at will, so a shared cap of 30 failures a
// minute bounds the guessing rate even then. While it trips, only browsers
// that never signed in here (or since the password changed) wait; known
// devices and existing sessions are unaffected.
const attemptsOverall = createRateLimiter({ windowMs: 60 * 1000, max: 30, maxKeys: 1 });
const ALL = "*";

function loginErrorUrl(locale: string, next: string, error: string, extra: Record<string, string> = {}) {
  const params = new URLSearchParams({ error, ...extra, next });
  return `/${locale}/login?${params.toString()}`;
}

type Attempt = {
  /** Limits this attempt counts towards. */
  limits: [RateLimiter, string][];
  passwordOk: () => Promise<boolean>;
  /** Sets this browser's cookies. */
  signIn: (res: NextResponse, https: boolean) => Promise<void>;
};

async function sharedPasswordAttempt(password: string, ip: string, deviceCookie?: string): Promise<Attempt> {
  const deviceId = await verifyDeviceToken(deviceCookie);
  return {
    limits: deviceId
      ? [[attemptsPerDevice, `device:${deviceId}`]]
      : [
          [attemptsPerIp, ip],
          [attemptsOverall, ALL],
        ],
    passwordOk: () => passwordMatches(password),
    signIn: async (res, https) => {
      res.cookies.set(SESSION_COOKIE, await createSessionToken(), sessionCookieOptions(https));
      // Re-issued (same id) so a device in regular use never expires.
      res.cookies.set(DEVICE_COOKIE, await createDeviceToken(deviceId ?? undefined), deviceCookieOptions(https));
    },
  };
}

async function accountAttempt(
  email: string,
  password: string,
  ip: string,
  origin: string | null,
  deviceCookie?: string
): Promise<Attempt> {
  const [user, device] = await Promise.all([findUserForSignIn(email), readUserDeviceToken(deviceCookie)]);
  const known = user && device?.userId === user.id ? device : null;
  return {
    limits: known
      ? [[attemptsPerDevice, `device:${known.id}`]]
      : [
          [attemptsPerIp, ip],
          [attemptsPerAccount, normalizeEmail(email)],
          [attemptsOverall, ALL],
        ],
    passwordOk: () => verifyPassword(password, user?.passwordHash),
    signIn: async (res, https) => {
      if (!user) return;
      await recordSignIn(user.id, origin);
      await signInUser(res.cookies, user, https, known?.id);
    },
  };
}

export async function POST(req: NextRequest) {
  const form = await readForm(req);
  const rawNext = formString(form, "next");
  const locale = requestLocale(req, formString(form, "locale"), rawNext);
  const next = safeNextPath(rawNext, `/${locale}`);
  // Route handlers get no built-in CSRF protection (Server Actions do). Mostly it is
  // no attack but a reverse proxy that keeps the host name to itself, so say that.
  if (!isSameOrigin(req.headers)) return seeOther(loginErrorUrl(locale, next, "proxy"));

  const mode = await authMode();
  if (mode === "off") return seeOther(next);
  if (mode === "accounts" && !authSecretSet()) return seeOther(loginErrorUrl(locale, next, "config"));

  const email = formString(form, "email");
  const password = formString(form, "password");
  if (password.length > MAX_PASSWORD_LENGTH || email.length > MAX_EMAIL_LENGTH) {
    return seeOther(loginErrorUrl(locale, next, "invalid"));
  }
  const ip = getClientIp(req.headers);
  const deviceCookie = req.cookies.get(DEVICE_COOKIE)?.value;
  const attempt =
    mode === "accounts"
      ? await accountAttempt(email, password, ip, browserOrigin(req.headers), deviceCookie)
      : await sharedPasswordAttempt(password, ip, deviceCookie);

  const gate = checkAll(attempt.limits);
  if (!gate.ok) {
    const minutes = String(Math.max(1, Math.ceil(gate.retryAfterMs / 60_000)));
    return seeOther(loginErrorUrl(locale, next, "throttled", { retry: minutes }), {
      "Retry-After": String(Math.ceil(gate.retryAfterMs / 1000)),
    });
  }

  if (!(await attempt.passwordOk())) return seeOther(loginErrorUrl(locale, next, "invalid"));

  for (const [limiter, key] of attempt.limits) {
    if (limiter === attemptsOverall) limiter.release(key);
    else limiter.reset(key);
  }
  const res = seeOther(next);
  await attempt.signIn(res, isHttpsRequest(req));
  return res;
}
