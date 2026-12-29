import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { routing } from "@/navigation";
import { PageContainer } from "@/components/app-shell/page-header";
import { firstParam } from "@/components/app-shell/query";
import { pagePath, requireSession } from "@/components/app-shell/require-session";
import { PriceList } from "@/components/products/price-list";
import { getPriceList } from "@/services/price-list";

export const dynamic = "force-dynamic";

type Params = Promise<{ locale: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const MAX_QUERY_LENGTH = 100;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Products" });
  return { title: t("title") };
}

export default async function ProductsPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const sp = await searchParams;
  await requireSession(locale, pagePath(locale, "/products", sp));
  setRequestLocale(locale);

  const q = firstParam(sp.q).slice(0, MAX_QUERY_LENGTH).trim();
  const page = Number.parseInt(firstParam(sp.page), 10);
  const { data, metadata } = await getPriceList({ q, page: Number.isFinite(page) ? page : 1 });

  return (
    <PageContainer className="space-y-5 md:space-y-6">
      <PriceList data={data} metadata={metadata} q={q} />
    </PageContainer>
  );
}
