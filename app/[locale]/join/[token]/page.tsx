import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AuthPage, signInBranding } from "@/components/auth/auth-page";
import { JoinForm } from "@/components/auth/join-form";
import { Button } from "@/components/ui/button";
import { Link, routing } from "@/navigation";
import { canResetByEmail } from "@/services/password-reset";
import { findUserByLink } from "@/services/users";

export const dynamic = "force-dynamic";

type Params = Promise<{ locale: string; token: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Auth" });
  // The address is the secret, so no other site gets it as a referrer. Not
  // "no-referrer": the form would then post without its origin and be refused.
  return { title: t("join.title"), robots: { index: false, follow: false }, referrer: "same-origin" };
}

/** Where a one-time link leads: choose a password, then straight in. */
export default async function JoinPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { locale, token } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const [t, tValidation, { logoUrl }, user, query] = await Promise.all([
    getTranslations("Auth"),
    getTranslations("Validation"),
    signInBranding(locale),
    findUserByLink(token),
    searchParams,
  ]);
  const page = {
    locale,
    logoUrl,
    languageHref: () => `/join/${encodeURIComponent(token)}`,
  };

  if (!user) {
    const hint = (await canResetByEmail()) ? t("join.expiredHintReset") : t("join.expiredHint");
    return (
      <AuthPage {...page} heading={t("join.expired")} description={hint}>
        <Button asChild variant="outline" className="h-11 w-full text-base">
          <Link href="/login">{t("toLogin")}</Link>
        </Button>
      </AuthPage>
    );
  }

  const code = typeof query.error === "string" ? query.error : "";
  const error =
    code === "config"
      ? t("errors.config")
      : code === "throttled"
        ? t("errors.throttled", { minutes: 15 })
        : tValidation.has(code as never)
          ? tValidation(code as never)
          : null;

  return (
    <AuthPage {...page} heading={t("join.title")} description={`${user.name} · ${user.email}`}>
      <JoinForm locale={locale} token={token} email={user.email} error={error} />
    </AuthPage>
  );
}
