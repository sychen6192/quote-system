"use client";

import type { ComponentProps } from "react";
import { useLocale } from "next-intl";
import { useAppConfig } from "@/components/providers/app-config-provider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { currencyName, currencyOptions } from "@/lib/currencies";
import { cn } from "@/lib/utils";

/** The currencies as options of a select: their code, and their name in the UI language. */
export function CurrencyItems({ current }: { current: string }) {
  const locale = useLocale();
  const { currency: configured } = useAppConfig();
  return currencyOptions(configured, current).map((code) => (
    <SelectItem key={code} value={code} textValue={code} className="min-h-11 md:min-h-8">
      {code}
      <span className="ml-2 text-muted-foreground">{currencyName(code, locale)}</span>
    </SelectItem>
  ));
}

/** Chooses a currency by its code; the trigger takes the props of a form control. */
export function CurrencyPicker({
  value,
  onChange,
  className,
  ...trigger
}: Omit<ComponentProps<typeof SelectTrigger>, "value" | "onChange"> & {
  value: string;
  onChange: (currency: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger {...trigger} className={cn("h-11 bg-background px-2.5 font-medium md:h-9", className)}>
        <SelectValue>{value}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end" className="max-h-[min(24rem,var(--radix-select-content-available-height))]">
        <CurrencyItems current={value} />
      </SelectContent>
    </Select>
  );
}
