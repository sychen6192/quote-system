"use client";

import { useId, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { saveProduct } from "@/actions/products";
import { CurrencyPicker } from "@/components/app-shell/currency-picker";
import { FormDialog } from "@/components/app-shell/form-dialog";
import { useSession } from "@/components/app-shell/session";
import { useAppConfig } from "@/components/providers/app-config-provider";
import { AdornedInput, RequiredMark, decimalInputProps, fieldClass } from "@/components/quote-form/field-bits";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { currencySymbol } from "@/lib/currencies";
import { applyFieldErrors } from "@/lib/form-errors";
import { fromCents } from "@/lib/money";
import { productSchema } from "@/lib/schemas/product";
import type { Product } from "@/services/price-list";

type Values = {
  name: string;
  description: string;
  unit: string;
  unitPrice: string;
  currency: string;
  isTaxable: boolean;
};

/** A product to change, or (without an id) what a new one starts with. */
export type ProductDraft = Partial<Product>;

/** Adds a product to the price list or changes one. */
export function ProductDialog({
  product,
  onSaved,
  onClose,
  returnFocusRef,
}: {
  product: ProductDraft;
  onSaved: () => void;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("Products");
  const tForm = useTranslations("QuoteForm");
  const { currency: configured, currencyLocale } = useAppConfig();
  const { sessionExpired, actionThrew } = useSession();
  const taxableId = useId();
  const unitsId = useId();
  const form = useForm<Values>({
    resolver: zodResolver(productSchema) as unknown as Resolver<Values>,
    defaultValues: {
      name: product.name ?? "",
      description: product.description ?? "",
      unit: product.unit ?? "",
      unitPrice: product.unitPrice == null ? "" : String(fromCents(product.unitPrice)),
      currency: product.currency ?? configured,
      isTaxable: product.isTaxable ?? true,
    },
  });
  const currency = useWatch({ control: form.control, name: "currency" });

  const submit = async (values: Values) => {
    const result = await saveProduct(values, product.id);
    if (result.success) {
      toast.success(t(product.id ? "saved" : "added", { name: values.name }));
      onSaved();
      onClose();
    } else if (result.code === "UNAUTHORIZED") {
      sessionExpired();
    } else if (result.code === "NOT_FOUND") {
      // Somebody else removed it.
      toast.error(t("gone"));
      onSaved();
      onClose();
    } else if (result.code !== "VALIDATION" || !applyFieldErrors(form, result.fieldErrors)) {
      toast.error(t(result.code === "FORBIDDEN" ? "adminsOnly" : "failed"));
    }
  };

  return (
    <FormDialog
      form={form}
      title={t(product.id ? "editTitle" : "addTitle")}
      submitLabel={t(product.id ? "save" : "add")}
      onSubmit={submit}
      onClose={onClose}
      actionThrew={actionThrew}
      returnFocusRef={returnFocusRef}
    >
      <FormField
        control={form.control}
        name="name"
        render={({ field }) => (
          <FormItem>
            <FormLabel>
              {t("fields.name")}
              <RequiredMark />
            </FormLabel>
            <FormControl>
              <Input {...field} aria-required="true" autoComplete="off" className={fieldClass} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="description"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("fields.description")}</FormLabel>
            <FormControl>
              <Textarea {...field} rows={2} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <div className="grid grid-cols-2 items-start gap-4 sm:grid-cols-[minmax(0,1fr)_6rem_minmax(0,1.4fr)]">
        <FormField
          control={form.control}
          name="unit"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("fields.unit")}</FormLabel>
              <FormControl>
                <Input {...field} list={unitsId} autoComplete="off" className={fieldClass} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="currency"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("fields.currency")}</FormLabel>
              <FormControl>
                <CurrencyPicker {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="unitPrice"
          render={({ field }) => (
            <FormItem className="col-span-2 sm:col-span-1">
              <FormLabel>{t("fields.unitPrice")}</FormLabel>
              <AdornedInput prefix={currencySymbol(currency, currencyLocale)}>
                {(className) => (
                  <FormControl>
                    <Input {...decimalInputProps(field)} className={`${fieldClass} ${className}`} />
                  </FormControl>
                )}
              </AdornedInput>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>
      <datalist id={unitsId}>
        {tForm("items.units")
          .split(",")
          .map((unit) => (
            <option key={unit} value={unit.trim()} />
          ))}
      </datalist>
      <FormField
        control={form.control}
        name="isTaxable"
        render={({ field }) => (
          <div className="flex min-h-11 items-center gap-3 md:min-h-9">
            <Switch id={taxableId} ref={field.ref} checked={field.value} onCheckedChange={field.onChange} onBlur={field.onBlur} />
            <Label htmlFor={taxableId}>{t("fields.isTaxable")}</Label>
          </div>
        )}
      />
    </FormDialog>
  );
}
