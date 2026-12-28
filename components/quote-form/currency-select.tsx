"use client";

import { useFormContext } from "react-hook-form";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { useAppConfig } from "@/components/providers/app-config-provider";
import { FormField } from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { currencyName, currencyOptions } from "@/lib/currencies";
import type { QuoteFormValues } from "@/lib/schemas/quote";
import { useMoney } from "./editor-context";
import { hasPrices } from "./form-model";

/** The quote's currency, beside the prices it applies to. Changing it converts nothing. */
export function CurrencySelect() {
  const t = useTranslations("QuoteForm");
  const locale = useLocale();
  const form = useFormContext<QuoteFormValues>();
  const { currency: configured } = useAppConfig();
  const { currency } = useMoney();

  const change = (next: string) => {
    if (next === currency) return;
    form.setValue("currency", next, { shouldDirty: true, shouldValidate: true });
    if (hasPrices(form.getValues())) toast.info(t("currency.changed", { currency: next }));
  };

  return (
    <FormField
      control={form.control}
      name="currency"
      render={({ field, fieldState }) => (
        <Select value={currency} onValueChange={change}>
          <SelectTrigger
            ref={field.ref}
            onBlur={field.onBlur}
            aria-label={t("fields.currency")}
            aria-invalid={fieldState.invalid || undefined}
            className="h-11 w-auto shrink-0 bg-background px-2.5 font-medium md:h-9"
          >
            <SelectValue>{currency}</SelectValue>
          </SelectTrigger>
          <SelectContent align="end" className="max-h-[min(24rem,var(--radix-select-content-available-height))]">
            {currencyOptions(configured, currency).map((code) => (
              <SelectItem key={code} value={code} textValue={code} className="min-h-11 md:min-h-8">
                {code}
                <span className="ml-2 text-muted-foreground">{currencyName(code, locale)}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    />
  );
}
