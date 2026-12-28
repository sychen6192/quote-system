import { NextResponse, type NextRequest } from "next/server";
import { DEFAULT_LOCALE, LOCALE_COOKIE_NAME, type AppLocale } from "@/i18n/locales";
import { isAppLocale, localeFromPath } from "./paths";

/**
 * 303 with a relative Location: the browser resolves it against the URL it
 * actually used, so it stays correct behind any reverse proxy.
 */
export function seeOther(location: string, headers?: Record<string, string>): NextResponse {
  return new NextResponse(null, {
    status: 303,
    headers: { Location: location, "Cache-Control": "no-store", ...headers },
  });
}

export function jsonError(code: string, status: number): NextResponse {
  return NextResponse.json({ error: code }, { status, headers: { "Cache-Control": "no-store" } });
}

/** Form body, or an empty one when the body is missing or not a form. */
export async function readForm(req: Request): Promise<FormData> {
  try {
    return await req.formData();
  } catch {
    return new FormData();
  }
}

export function formString(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}

/** The browser is on HTTPS, as reported by the reverse proxy (Next sets the header itself without one). */
export function forwardedHttps(headers: { get(name: string): string | null }): boolean {
  return headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase() === "https";
}

export function isHttpsRequest(req: NextRequest): boolean {
  return forwardedHttps(req.headers) || req.nextUrl.protocol === "https:";
}

/** Form field → path of `fromPath` → language cookie (NEXT_LOCALE) → default. */
export function requestLocale(req: NextRequest, formLocale: string, fromPath?: string): AppLocale {
  if (isAppLocale(formLocale)) return formLocale;
  const pathLocale = fromPath ? localeFromPath(fromPath) : null;
  if (pathLocale) return pathLocale;
  const cookie = req.cookies.get(LOCALE_COOKIE_NAME)?.value;
  return isAppLocale(cookie) ? cookie : DEFAULT_LOCALE;
}
