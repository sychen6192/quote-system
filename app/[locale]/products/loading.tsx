import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { PageContainer } from "@/components/app-shell/page-header";

export default function ProductsLoading() {
  const t = useTranslations("Common");
  return (
    <PageContainer>
      <div aria-busy="true" className="space-y-5 md:space-y-6">
        <span className="sr-only" role="status">
          {t("loading")}
        </span>
        <div className="flex items-end justify-between gap-3">
          <div className="space-y-2">
            <Skeleton className="h-8 w-28" />
            <Skeleton className="h-4 w-24" />
          </div>
          <Skeleton className="h-10 w-40 rounded-lg sm:h-9" />
        </div>
        <Skeleton className="h-11 max-w-xl rounded-lg md:h-10" />
        <div className="overflow-hidden rounded-xl border bg-card shadow-card">
          <div className="hidden h-11 border-b bg-muted/50 md:block" />
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="flex h-[3.75rem] items-center gap-6 border-b px-4 last:border-0 md:px-5">
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="h-3 w-1/4" />
              </div>
              <Skeleton className="hidden h-4 w-8 md:block" />
              <Skeleton className="h-4 w-16" />
            </div>
          ))}
        </div>
      </div>
    </PageContainer>
  );
}
