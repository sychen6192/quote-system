"use client";

import { useId, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatIsoDate } from "@/components/app-shell/format";
import { Link } from "@/navigation";
import { Button } from "@/components/ui/button";
import type { DisplayStatus } from "@/lib/status";
import { cn } from "@/lib/utils";
import type { SectionId } from "./form-model";

/** A notice above the form; "warning" ones (the customer has seen this quote) carry a stripe. */
function Banner({
  warning = false,
  title,
  children,
  actions,
  className,
}: {
  warning?: boolean;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative flex flex-col gap-3 overflow-hidden rounded-xl border bg-card py-3 pr-4 shadow-card sm:flex-row sm:items-center",
        warning
          ? "pl-5 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-warning"
          : "pl-4",
        className
      )}
    >
      <div className="min-w-0 flex-1 text-sm">
        {title && <p className="font-semibold text-foreground">{title}</p>}
        {children && <div className="text-muted-foreground">{children}</div>}
      </div>
      {actions && <div className="flex shrink-0 gap-2 sm:ml-auto">{actions}</div>}
    </div>
  );
}

export function DraftRestoreBanner({
  name = "",
  savedAt,
  outdated = false,
  both = null,
  onRestore,
  onDiscard,
}: {
  /** Which one, as there may be several. */
  name?: string;
  savedAt: number;
  /** The quote has been changed since. */
  outdated?: boolean;
  /** Where that and the draft changed the same; null when that is not known. */
  both?: SectionId[] | null;
  onRestore: () => void;
  onDiscard: () => void;
}) {
  const t = useTranslations("QuoteForm.banners");
  const ts = useTranslations("QuoteForm.sections");
  const locale = useLocale();
  const about = useId();
  // The device's own clock and zone: "when did I type this".
  const when = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(savedAt);
  return (
    <section aria-label={t("draftTitle")}>
      <Banner
        title={t("draftTitle")}
        actions={
          <>
            <Button type="button" variant="ghost" onClick={onDiscard} aria-describedby={about} className="h-11 flex-1 sm:h-9 sm:flex-none">
              {t("discard")}
            </Button>
            <Button type="button" onClick={onRestore} aria-describedby={about} className="h-11 flex-1 sm:h-9 sm:flex-none">
              {t("restore")}
            </Button>
          </>
        }
      >
        <p id={about} className="break-words">
          {name && (
            <>
              <strong className="font-semibold text-foreground">{name}</strong>
              {" · "}
            </>
          )}
          {!outdated
            ? t("draftBody", { when })
            : both === null
              ? t("draftOutdated", { when })
              : both.length === 0
                ? t("draftAdds", { when })
                : t("draftBoth", { when, sections: new Intl.ListFormat(locale).format(both.map((id) => ts(id))) })}
        </p>
      </Banner>
    </section>
  );
}

export function DuplicatedBanner({ id, quotationNumber }: { id: number; quotationNumber: string }) {
  const t = useTranslations("QuoteForm.banners");
  return (
    <Banner
      actions={
        <Button asChild variant="outline" className="h-11 w-full bg-background sm:h-9 sm:w-auto">
          <Link href={`/quotes/${id}`}>{t("viewOriginal")}</Link>
        </Button>
      }
    >
      {t.rich("duplicated", {
        number: quotationNumber,
        strong: (chunks) => <strong className="font-semibold text-foreground tabular-nums">{chunks}</strong>,
      })}
    </Banner>
  );
}

export function CustomerPrefilledBanner({ company }: { company: string }) {
  const t = useTranslations("QuoteForm.banners");
  return (
    <Banner>
      {t.rich("customerPrefilled", {
        company,
        strong: (chunks) => <strong className="font-semibold text-foreground">{chunks}</strong>,
      })}
    </Banner>
  );
}

/**
 * Editing a quote the customer has already seen: say what saving will do,
 * and that an expired one needs a new validity date.
 */
export function StatusNoticeBanner({
  status,
  validUntil,
  onSetValidity,
}: {
  status: DisplayStatus;
  validUntil: string;
  onSetValidity: () => void;
}) {
  const t = useTranslations("QuoteForm.banners");
  const locale = useLocale();
  const action = "h-11 w-full bg-background sm:h-9 sm:w-auto";
  switch (status) {
    case "expired":
      return (
        <Banner
          warning
          actions={
            <Button type="button" variant="outline" onClick={onSetValidity} className={action}>
              {t("setValidity")}
            </Button>
          }
        >
          {t("statusExpired", { date: formatIsoDate(validUntil, locale) })}
        </Banner>
      );
    case "sent":
      return <Banner warning>{t("statusSent")}</Banner>;
    default:
      return null;
  }
}
