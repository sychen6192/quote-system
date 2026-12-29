import type { ComponentProps, ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { Link } from "@/navigation";
import { LOCALES, type AppLocale } from "@/i18n/locales";
import { pickCompanyName } from "@/lib/company-name";
import { getPublicConfig } from "@/services/settings";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";

const LOCALE_NAMES: Record<AppLocale, string> = {
  en: "English",
  "zh-TW": "繁體中文",
};

const FALLBACK_LOGO = "/api/branding/logo";

/** The company as signed-out pages show it. */
export async function signInBranding(locale: string): Promise<{ name: string; logoUrl: string }> {
  const t = await getTranslations("Metadata");
  try {
    const config = await getPublicConfig();
    return {
      name: config.isDefaultCompany
        ? t("title")
        : pickCompanyName(config.companyName, config.companyNameLocal, locale),
      logoUrl: config.logoUrl || FALLBACK_LOGO,
    };
  } catch {
    // The sign-in page must keep working while the settings store is unreachable.
    return { name: t("title"), logoUrl: FALLBACK_LOGO };
  }
}

/** Signed-out page: the company's logo, a heading and at most one form, with a language switch below. */
export async function AuthPage({
  locale,
  logoUrl,
  heading,
  description,
  languageHref,
  children,
}: {
  locale: AppLocale;
  logoUrl: string;
  heading: string;
  description?: ReactNode;
  /** This page in another language. */
  languageHref: (locale: AppLocale) => ComponentProps<typeof Link>["href"];
  children?: ReactNode;
}) {
  const t = await getTranslations("Auth");
  return (
    <div className="flex min-h-dvh flex-col pb-safe-8 pl-safe-4 pr-safe-4 pt-safe-3">
      <div className="flex justify-end">
        <ThemeToggle />
      </div>

      <div className="flex flex-1 flex-col items-center justify-center py-8">
        <div className="w-full max-w-sm">
          <div className="rounded-2xl border bg-card p-6 text-card-foreground shadow-elevated sm:p-8">
            <div className="flex flex-col items-center gap-5 text-center">
              <div className="flex h-16 min-w-16 max-w-[13rem] items-center justify-center rounded-2xl bg-paper px-3 shadow-card ring-1 ring-border">
                {/* eslint-disable-next-line @next/next/no-img-element -- cache-busted branding route, no optimisation */}
                <img
                  src={logoUrl}
                  alt=""
                  width={160}
                  height={40}
                  fetchPriority="high"
                  className="h-10 w-auto max-w-full object-contain"
                />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-balance text-2xl font-semibold tracking-tight">{heading}</h1>
                {description ? (
                  <p className="break-words text-sm text-muted-foreground">{description}</p>
                ) : null}
              </div>
            </div>

            {children ? <div className="mt-7">{children}</div> : null}
          </div>

          <nav aria-label={t("language")} className="mt-6 flex justify-center">
            <div className="inline-flex items-center gap-1 rounded-full border bg-card p-1 text-sm shadow-card">
              {LOCALES.map((l) => (
                <Link
                  key={l}
                  href={languageHref(l)}
                  locale={l}
                  lang={l}
                  aria-current={l === locale ? "page" : undefined}
                  className={cn(
                    "inline-flex h-11 items-center rounded-full px-3.5 font-medium transition-colors sm:h-9",
                    l === locale
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  {LOCALE_NAMES[l]}
                </Link>
              ))}
            </div>
          </nav>
        </div>
      </div>
    </div>
  );
}
