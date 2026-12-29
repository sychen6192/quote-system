// Where a quote's customer page is, and whether there can be one.
import "server-only";
import type { AppLocale } from "@/i18n/locales";
import { authMode } from "@/lib/auth/accounts";
import { requestOrigin } from "@/lib/auth/http";
import type { EffectiveSettings } from "@/lib/settings/types";
import { canShare, shareToken } from "./share-token";

/**
 * Why no links can be handed out:
 * - signInOff: whoever can open a link could open everything else too
 * - noSecret: AUTH_SECRET, which signs the links, is not set
 */
export type SharingBlock = "signInOff" | "noSecret";

export async function sharingBlock(): Promise<SharingBlock | null> {
  if ((await authMode()) === "off") return "signInOff";
  return canShare() ? null : "noSecret";
}

type HeaderSource = { get(name: string): string | null };

/** The address set in Settings, else the one this request came in on; null when there can be no links. */
export async function sharingOrigin(
  settings: Pick<EffectiveSettings, "quote">,
  headers: HeaderSource
): Promise<string | null> {
  if (await sharingBlock()) return null;
  return settings.quote.publicUrl || requestOrigin(headers);
}

export function customerLink(origin: string, locale: AppLocale, key: string): string {
  return `${origin}/${locale}/q/${shareToken(key)}`;
}
