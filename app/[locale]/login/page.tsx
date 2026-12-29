import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AuthPage, signInBranding } from "@/components/auth/auth-page";
import { LoginForm, type LoginError } from "@/components/auth/login-form";
import { authMode } from "@/lib/auth/accounts";
import { safeNextPath } from "@/lib/auth/paths";
import { routing } from "@/navigation";
import { canResetByEmail } from "@/services/password-reset";

export const dynamic = "force-dynamic";

type Params = Promise<{ locale: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const ERRORS: readonly LoginError[] = ["invalid", "throttled", "config", "proxy"];

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

// Switching language on the sign-in page should also switch where it leads.
function withLocale(path: string, from: string, to: string): string {
  const prefix = `/${from}`;
  if (path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`)) {
    return `/${to}${path.slice(prefix.length)}`;
  }
  return path;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Auth" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function LoginPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const sp = await searchParams;
  const next = safeNextPath(first(sp.next), `/${locale}`);

  const mode = await authMode();
  if (mode === "off") redirect(next);

  const t = await getTranslations("Auth");
  const [{ name, logoUrl }, canReset] = await Promise.all([signInBranding(locale), canResetByEmail()]);

  const error = ERRORS.find((code) => code === first(sp.error)) ?? null;
  const retry = Number(first(sp.retry));
  const retryMinutes = Number.isInteger(retry) && retry > 0 && retry <= 60 ? retry : undefined;

  return (
    <AuthPage
      locale={locale}
      logoUrl={logoUrl}
      heading={t("heading", { name })}
      languageHref={(l) => ({ pathname: "/login", query: { next: withLocale(next, locale, l) } })}
    >
      <LoginForm
        locale={locale}
        next={next}
        accounts={mode === "accounts"}
        canReset={canReset}
        error={error}
        retryMinutes={retryMinutes}
      />
    </AuthPage>
  );
}
