import { useId, type CSSProperties, type ReactNode } from "react";
import { Link } from "@/navigation";
import { figureWidthEm } from "@/components/app-shell/format";
import { cn } from "@/lib/utils";
import { AcceptedTrend } from "./accepted-trend";
import type { TrendModel } from "./trend-model";

export type KeyFigure = {
  href: string;
  label: string;
  value: ReactNode;
  /** the same figure in other currencies, e.g. "+ US$12,300.00" */
  more?: string;
  hint?: ReactNode;
};

/**
 * Font size that fits the figure on one line: the given maximum, scaled down
 * (via container units) for very large amounts rather than cutting digits off.
 */
function fittedFontSize(value: ReactNode): CSSProperties | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const em = figureWidthEm(String(value)) * 1.06;
  return { fontSize: `min(var(--figure-max), calc(100cqi / ${em.toFixed(2)}))` };
}

/**
 * The dashboard's lead: what was accepted this month, the months before it,
 * and the other key figures as one ruled strip. Each figure links to the
 * quotes it counts.
 */
export function AcceptedPanel({
  title,
  value,
  more,
  context,
  trend,
  figures,
  figuresLabel,
  className,
}: {
  title: string;
  /** formatted money */
  value: string;
  /** the same in other currencies, e.g. "+ US$12,300.00" */
  more?: string;
  /** one line under the figure, e.g. "2 quotes · Last month $346,500" */
  context: ReactNode;
  trend: TrendModel;
  figures: KeyFigure[];
  figuresLabel: string;
  className?: string;
}) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className={cn("overflow-hidden rounded-xl border bg-card shadow-card", className)}
    >
      <div className="p-5 md:p-6">
        <h2 id={titleId} className="text-sm font-medium text-muted-foreground">
          {title}
        </h2>
        {/* Proportional figures: tabular digits look loose at this size. */}
        <div className="mt-2 @container">
          <p
            style={fittedFontSize(value)}
            className="truncate text-[length:var(--figure-max)] font-semibold leading-none tracking-tight text-foreground [--figure-max:3rem]"
          >
            {value}
          </p>
        </div>
        {more ? (
          <p className="money mt-2 text-lg font-semibold leading-snug tracking-tight text-foreground">
            {more}
          </p>
        ) : null}
        <p className="mt-2.5 text-sm text-muted-foreground">{context}</p>
        <AcceptedTrend model={trend} className="mt-6" />
      </div>

      {/* gap-px over the border colour draws the hairlines between cells in any layout. */}
      <div
        role="group"
        aria-label={figuresLabel}
        className="grid grid-cols-2 gap-px border-t bg-border md:grid-cols-4"
      >
        {figures.map((figure) => (
          <Link
            key={figure.label}
            href={figure.href}
            className="min-w-0 bg-card px-5 py-4 transition-colors hover:bg-muted/50 focus-visible:relative"
          >
            <span className="block truncate text-sm text-muted-foreground">{figure.label}</span>
            <span className="mt-1 block @container">
              <span
                style={fittedFontSize(figure.value)}
                className="block truncate text-[length:var(--figure-max)] font-semibold leading-tight tracking-tight text-foreground [--figure-max:1.375rem]"
              >
                {figure.value}
              </span>
            </span>
            {figure.more ? (
              <span className="money block text-sm font-medium text-foreground">{figure.more}</span>
            ) : null}
            {figure.hint ? (
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">{figure.hint}</span>
            ) : null}
          </Link>
        ))}
      </div>
    </section>
  );
}
