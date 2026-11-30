import type { CSSProperties, ReactNode } from "react";
import { Link } from "@/navigation";
import { figureWidthEm } from "@/components/app-shell/format";

/**
 * Font size that fits the figure on one line in its card: the card's own
 * maximum, scaled down (via container units) for very large amounts rather
 * than cutting digits off.
 */
function fittedFontSize(value: ReactNode): CSSProperties | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const em = figureWidthEm(String(value)) * 1.06;
  return { fontSize: `min(var(--kpi-value-max), calc(100cqi / ${em.toFixed(2)}))` };
}

/**
 * A key figure that links to the filtered quotes list. Cards share rows
 * (CSS subgrid), so labels, figures and hints line up across a row even
 * when one label wraps.
 */
export function KpiCard({
  href,
  label,
  value,
  hint,
}: {
  href: string;
  label: string;
  value: ReactNode;
  hint: ReactNode;
}) {
  // Each row is its own @container (a subgrid cannot be one: container-type
  // implies layout containment, which turns subgrid off).
  return (
    <Link
      href={href}
      className="row-span-3 grid min-w-0 grid-rows-subgrid gap-y-0 rounded-xl border bg-card p-4 shadow-card transition-[box-shadow,border-color] hover:border-primary/30 hover:shadow-elevated md:p-5"
    >
      <span className="text-sm font-medium leading-snug text-muted-foreground">{label}</span>
      <div className="mt-3 self-end @container">
        <div
          style={fittedFontSize(value)}
          className="money truncate text-[length:var(--kpi-value-max)] font-semibold leading-tight tracking-tight text-foreground [--kpi-value-max:1.25rem] @[12rem]:[--kpi-value-max:1.5rem] @[16rem]:[--kpi-value-max:1.75rem]"
        >
          {value}
        </div>
      </div>
      <div className="mt-1 @container">
        <div className="text-xs leading-snug text-muted-foreground @[14rem]:text-sm">{hint}</div>
      </div>
    </Link>
  );
}
