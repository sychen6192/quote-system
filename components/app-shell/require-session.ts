import "server-only";
import { redirect } from "next/navigation";
import type { AppLocale } from "@/i18n/locales";
import type { Viewer } from "@/lib/auth/accounts";
import { getViewer } from "@/lib/auth/guard";
import { loginPath, safeNextPath } from "@/lib/auth/paths";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The page's own URL (`/zh-TW/quotes?status=sent`), for the sign-in page to
 * lead back to. `path` is the part after the locale ("" for the dashboard).
 */
export function pagePath(locale: AppLocale, path: string, searchParams?: SearchParams): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams ?? {})) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      query.append(key, item);
    }
  }
  const search = query.toString();
  return `/${locale}${path === "/" ? "" : path}${search ? `?${search}` : ""}`;
}

/**
 * Defence in depth behind proxy.ts, first thing in every page, layout and
 * metadata function that reads private data: a signed-out request is sent to
 * the sign-in page before anything is loaded (a route the proxy missed, like
 * the old /_next/<page> leak, renders nothing private). Always passes while
 * sign-in is off.
 */
export async function requireSession(locale: AppLocale, currentPath: string): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect(loginPath(locale, safeNextPath(currentPath, `/${locale}`)));
  return viewer;
}

/** The same for pages only administrators may open; others land on their own account page. */
export async function requireAdminSession(locale: AppLocale, currentPath: string): Promise<Viewer> {
  const viewer = await requireSession(locale, currentPath);
  if (!viewer.isAdmin) redirect(pagePath(locale, "/account"));
  return viewer;
}
