import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountView } from "@/components/account/account-view";
import { PageContainer, PageHeader } from "@/components/app-shell/page-header";
import { pagePath, requireSession } from "@/components/app-shell/require-session";
import { LogoutButton } from "@/components/auth/logout-button";
import { routing } from "@/navigation";

export const dynamic = "force-dynamic";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Account" });
  return { title: t("title") };
}

export default async function AccountPage({ params }: { params: Params }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const { user } = await requireSession(locale, pagePath(locale, "/account"));
  if (!user) redirect(pagePath(locale, "/"));
  setRequestLocale(locale);
  const t = await getTranslations("Account");

  return (
    <PageContainer>
      <PageHeader title={t("title")} actions={<LogoutButton variant="outline" size="default" className="h-11 md:h-9" />} />
      <AccountView user={{ name: user.name, email: user.email, role: user.role }} />
    </PageContainer>
  );
}
