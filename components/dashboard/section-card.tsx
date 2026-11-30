import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Dashboard panel: title (+ count badge / action) above its content. */
export function SectionCard({
  title,
  count,
  countLabel,
  action,
  children,
  className,
}: {
  title: string;
  count?: number;
  /** What screen readers hear for the count badge, e.g. "4 quotes" */
  countLabel?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("overflow-hidden rounded-xl border bg-card shadow-card", className)}>
      <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-4">
        <h2 className="flex min-w-0 items-center gap-2 text-base font-semibold tracking-tight text-foreground">
          {title}
          {count ? (
            <>
              <span
                aria-hidden={countLabel ? true : undefined}
                className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground"
              >
                {count}
              </span>
              {countLabel ? <span className="sr-only">{countLabel}</span> : null}
            </>
          ) : null}
        </h2>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}
