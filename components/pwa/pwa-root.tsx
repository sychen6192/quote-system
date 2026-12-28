"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { isCustomerPage } from "@/components/app-shell/nav-config";
import { useAppConfig } from "@/components/providers/app-config-provider";
import { getDraftStorage } from "@/lib/form-drafts";
import { PWA_LOGOUT_EVENT, isLoginPath, themeColorFor } from "@/lib/pwa/platform";
import { beginSignOut, settleSignOut } from "@/lib/pwa/sign-out";
import { usePathname as useLocalePathname } from "@/navigation";
import { OfflineBanner } from "./offline-banner";
import { useInstallPrompt } from "./use-pwa";
import { clearServiceWorkerCaches, useServiceWorker } from "./use-service-worker";

// <meta name="theme-color"> follows the theme actually shown (manual choice
// included), so the status bar / title bar blends with the top bar.
function useThemeColorSync(pathname: string | null) {
  const { resolvedTheme } = useTheme();
  useEffect(() => {
    if (!resolvedTheme) return;
    const color = themeColorFor(resolvedTheme);
    const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
    if (metas.length === 0) {
      const meta = document.createElement("meta");
      meta.name = "theme-color";
      meta.content = color;
      document.head.appendChild(meta);
      return;
    }
    // Media-specific variants too: the user's choice beats the system's.
    metas.forEach((meta) => {
      meta.content = color;
    });
  }, [resolvedTheme, pathname]);
}

function getSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Whether the browser is going to ask: that is up to the forms with unsaved changes. */
const asksBeforeLeaving = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

// Shared devices: signing out drops the worker's caches and the quote
// editor's autosaved drafts (lib/pwa/sign-out.ts).
function useSignOutCleanup(pathname: string | null) {
  useEffect(() => {
    const onLogout = () => {
      void clearServiceWorkerCaches();
      beginSignOut(getDraftStorage(), getSessionStorage(), asksBeforeLeaving());
    };
    window.addEventListener(PWA_LOGOUT_EVENT, onLogout);
    return () => window.removeEventListener(PWA_LOGOUT_EVENT, onLogout);
  }, []);

  useEffect(() => {
    if (!pathname) return;
    settleSignOut(window.location, getDraftStorage(), getSessionStorage());
    // Caches also when the session ended some other way (expiry, another
    // tab); drafts survive that, so unsaved work can be restored.
    if (isLoginPath(pathname)) void clearServiceWorkerCaches();
  }, [pathname]);
}

function useInstalledToast() {
  const t = useTranslations("Pwa.install");
  const { appName } = useAppConfig();
  const { installed } = useInstallPrompt();
  const shown = useRef(false);
  useEffect(() => {
    if (!installed || shown.current) return;
    shown.current = true;
    toast.success(t("installedTitle"), {
      id: "pwa-installed",
      description: t("installedDescription", { name: appName }),
    });
  }, [installed, t, appName]);
}

/**
 * Mounted once in the [locale] layout: service worker + update toast,
 * offline notice, theme-color sync, cache and draft cleanup on sign-out
 * and the "installed" toast.
 */
export function PwaRoot() {
  const pathname = usePathname();
  const appPathname = useLocalePathname();
  // A customer comes for one page: nothing to keep on their device.
  useServiceWorker({ enabled: !isCustomerPage(appPathname) });
  useThemeColorSync(pathname);
  useSignOutCleanup(pathname);
  useInstalledToast();
  return <OfflineBanner />;
}
