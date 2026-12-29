"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { TrendModel } from "./trend-model";

/**
 * Accepted amount per month as columns: this month in the brand colour, the
 * earlier ones in grey. Pointing at, tapping or focusing a column (arrow keys
 * move along) shows that month above the chart; otherwise the line reads the
 * total of the whole range.
 */
export function AcceptedTrend({ model, className }: { model: TrendModel; className?: string }) {
  const t = useTranslations("Dashboard.accepted");
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const { bars, ticks } = model;
  const range = { months: bars.length, currency: model.currency ?? "none" };
  const last = bars.length - 1;
  const active = hovered ?? focused;
  const shown = active === null ? null : bars[active];
  const columns = { gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = focused ?? last;
    const to =
      event.key === "ArrowLeft"
        ? from - 1
        : event.key === "ArrowRight"
          ? from + 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (to === null) return;
    event.preventDefault();
    buttons.current[Math.min(Math.max(to, 0), last)]?.focus();
  };

  return (
    <div className={cn("@container", className)}>
      <p className="flex items-baseline justify-between gap-3 text-sm">
        <span className="truncate text-muted-foreground">
          {shown ? `${shown.name} · ${t("quotes", { count: shown.count })}` : t("range", range)}
        </span>
        <span className="money font-semibold text-foreground">{shown ? shown.amount : model.total}</span>
      </p>

      <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        <div
          aria-hidden="true"
          className="flex h-28 flex-col-reverse justify-between text-right text-[11px] leading-none tabular-nums text-muted-foreground sm:h-32"
        >
          {ticks.map((tick) => (
            <span
              key={tick.ratio}
              className={cn(tick.ratio === 0 && "translate-y-1/2", tick.ratio === 1 && "-translate-y-1/2")}
            >
              {tick.label}
            </span>
          ))}
        </div>

        <div className="relative h-28 border-b sm:h-32">
          {ticks
            .filter((tick) => tick.ratio > 0)
            .map((tick) => (
              <div
                key={tick.ratio}
                aria-hidden="true"
                className="absolute inset-x-0 border-t"
                style={{ bottom: `${tick.ratio * 100}%` }}
              />
            ))}
          {ticks.length === 0 ? (
            <p className="absolute inset-0 flex items-center justify-center px-4 text-center text-sm text-muted-foreground">
              {t("empty", { months: bars.length })}
            </p>
          ) : null}
          <div
            role="group"
            aria-label={t("chart", range)}
            className="absolute inset-0 grid"
            style={columns}
            onKeyDown={onKeyDown}
            onPointerLeave={() => setHovered(null)}
          >
            {bars.map((bar, index) => (
              <button
                key={bar.month}
                ref={(node) => {
                  buttons.current[index] = node;
                }}
                type="button"
                tabIndex={index === (focused ?? last) ? 0 : -1}
                aria-label={t("month", { month: bar.name, amount: bar.amount, count: bar.count })}
                onPointerEnter={() => setHovered(index)}
                onFocus={() => setFocused(index)}
                onBlur={() => setFocused(null)}
                className={cn(
                  "flex h-full min-w-0 cursor-default items-end justify-center rounded-t-md px-[3px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  active === index && "bg-muted"
                )}
              >
                <span
                  className={cn(
                    "w-full max-w-6 rounded-t-[4px]",
                    bar.current ? "bg-primary" : "bg-chart-context"
                  )}
                  style={{ height: `${bar.ratio * 100}%`, minHeight: bar.ratio > 0 ? 2 : 0 }}
                />
              </button>
            ))}
          </div>
        </div>

        <div aria-hidden="true" />
        <div
          aria-hidden="true"
          className="grid pt-1.5 text-center text-[11px] leading-4 text-muted-foreground"
          style={columns}
        >
          {bars.map((bar, index) => (
            <span
              key={bar.month}
              className={cn(
                "truncate",
                // Narrow cards have room for every other month only (invisible
                // keeps the label's column, so the others stay under their bars).
                (last - index) % 2 === 1 && "invisible @md:visible",
                (bar.current || active === index) && "font-medium text-foreground"
              )}
            >
              {bar.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
