"use client";

import { useCallback, useState } from "react";
import { ChevronLeft, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { StatusBadge } from "@/components/quotes/quote-status-badge";
import { useSaveQuoteStatus } from "@/components/quotes/use-quote-status";
import { Button } from "@/components/ui/button";
import { Link, useRouter } from "@/navigation";

/** What the edit page shows for an accepted quote: it stays as the customer agreed to it. */
export function LockedQuote({
  quoteId,
  quotationNumber,
  signer,
}: {
  quoteId: number;
  quotationNumber: string;
  /** who accepted it online, if the customer did */
  signer: string | null;
}) {
  const t = useTranslations("QuoteForm");
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const { saveStatus } = useSaveQuoteStatus(useCallback(() => router.push("/quotes"), [router]));

  const reopen = async () => {
    setPending(true);
    // Once it is a draft, this page is the editor.
    if (!(await saveStatus(quoteId, "accepted", "draft", { voidSignature: true }))) setPending(false);
  };

  return (
    <div className="mx-auto w-full max-w-[60rem] px-4 pb-28 pt-4 md:px-6 md:pt-6 xl:px-8">
      <Link
        href={`/quotes/${quoteId}`}
        aria-label={t("header.backTo", { target: quotationNumber })}
        className="-ml-1.5 inline-flex min-h-11 items-center gap-1 rounded-md px-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground md:min-h-8"
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
        {quotationNumber}
      </Link>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="min-w-0 break-words text-2xl font-bold tracking-tight text-foreground md:text-3xl">
          {t("header.editTitle", { number: quotationNumber })}
        </h1>
        <span className="rounded-full bg-card">
          <StatusBadge status="accepted" size="md" />
        </span>
      </div>

      <div className="mt-5 rounded-xl border bg-card p-4 shadow-card sm:p-6 md:mt-6">
        <p className="font-semibold text-foreground">{t("locked.title")}</p>
        {signer !== null ? (
          <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {t("locked.signed", { name: signer })}
          </p>
        ) : null}
        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <Button asChild className="h-11 sm:h-9">
            <Link href={{ pathname: "/quotes/new", query: { from: String(quoteId) } }}>{t("locked.duplicate")}</Link>
          </Button>
          <Button variant="outline" onClick={() => void reopen()} disabled={pending} className="h-11 sm:h-9">
            {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {t("locked.reopen")}
          </Button>
        </div>
      </div>
    </div>
  );
}
