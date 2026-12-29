"use client";

import { useFormContext } from "react-hook-form";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CurrencyPicker } from "@/components/app-shell/currency-picker";
import { FormField } from "@/components/ui/form";
import type { QuoteFormValues } from "@/lib/schemas/quote";
import { useMoney } from "./editor-context";
import { hasPrices } from "./form-model";

/** The quote's currency, beside the prices it applies to. Changing it converts nothing. */
export function CurrencySelect() {
  const t = useTranslations("QuoteForm");
  const form = useFormContext<QuoteFormValues>();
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
        <CurrencyPicker
          ref={field.ref}
          value={currency}
          onChange={change}
          onBlur={field.onBlur}
          aria-label={t("fields.currency")}
          aria-invalid={fieldState.invalid || undefined}
          className="w-auto shrink-0"
        />
      )}
    />
  );
}
