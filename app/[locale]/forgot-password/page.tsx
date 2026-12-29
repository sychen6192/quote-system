import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AuthPage, signInBranding } from "@/components/auth/auth-page";
import { ForgotForm } from "@/components/auth/forgot-form";
import { Button } from "@/components/ui/button";
import { Link, redirect, routing } from "@/navigation";
import { canResetByEmail } from "@/services/password-reset";

export const dynamic = "force-dynamic";

type Params = Promise<{ locale: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Auth" });
  return { title: t("forgot.title"), robots: { index: false, follow: false } };
}

/** Asks for a link to choose a new password (app/api/auth/forgot answers back here). */
export default async function ForgotPasswordPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  if (!(await canResetByEmail())) redirect({ href: "/login", locale });

  const [t, tValidation, { logoUrl }, query] = await Promise.all([
    getTranslations("Auth"),
    getTranslations("Validation"),
    signInBranding(locale),
    searchParams,
  ]);
  const sent = query.sent === "1";
  const page = {
    locale,
    logoUrl,
    languageHref: () => ({ pathname: "/forgot-password", query: sent ? { sent: "1" } : {} }),
  };

  if (sent) {
    return (
      <AuthPage {...page} heading={t("forgot.sent")} description={t("forgot.sentHint")}>
        <Button asChild variant="outline" className="h-11 w-full text-base">
          <Link href="/login">{t("toLogin")}</Link>
        </Button>
      </AuthPage>
    );
  }

  const code = typeof query.error === "string" ? query.error : "";
  const retry = Number(query.retry);
  const error =
    code === "throttled"
      ? t("errors.throttled", { minutes: Number.isInteger(retry) && retry > 0 && retry <= 60 ? retry : 60 })
      : tValidation.has(code as never)
        ? tValidation(code as never)
        : null;

  return (
    <AuthPage {...page} heading={t("forgot.title")} description={t("forgot.hint")}>
      <ForgotForm locale={locale} error={error} />
    </AuthPage>
  );
}
