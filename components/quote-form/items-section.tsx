// Adapted from Invoify (https://github.com/al1abb/invoify), MIT License, Copyright (c) 2023 Ali Abbasov.
// (SingleItem: one card per line on a phone, a grid row when the container is
// wide; up/down reorder as the keyboard alternative to drag.)
// A filled-in card folds to one summary line, after Invoicerr's phone editor.
"use client";

import {
  useCallback,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  useFieldArray,
  useFormContext,
  useFormState,
  useWatch,
  type FieldPath,
} from "react-hook-form";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Copy,
  MoreHorizontal,
  Tag,
  Trash2,
} from "lucide-react";
import { importProductRows } from "@/actions/products";
import { searchProducts } from "@/actions/search";
import { useViewer } from "@/components/providers/viewer-provider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FieldError } from "@/components/ui/field-error";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ACTION_TOAST_DURATION_MS } from "@/components/ui/toast-layer";
import { fromCents, lineAmount, toCents } from "@/lib/money";
import type { QuoteFormValues, QuoteItemFormValues } from "@/lib/schemas/quote";
import { cn } from "@/lib/utils";
import type { ProductOption } from "@/services/products";
import { AsyncCombobox, Highlight } from "./async-combobox";
import { useEditor, useMoney, useRevealListener, useSubmittingListener } from "./editor-context";
import { AdornedInput, RequiredMark, WrappingMoney, decimalInputProps, fieldClass } from "./field-bits";
import { emptyItem, lenientNumber, trailingBlankItemIndexes } from "./form-model";
import { browserIsOffline } from "./search-runner";

type RowActions = {
  moveUp(index: number): void;
  moveDown(index: number): void;
  duplicate(index: number): void;
  remove(index: number): void;
  /** For administrators only: adds the line to the price list or updates it there. */
  saveToPriceList?(index: number): void;
  /** Enter in a price field: next row, or a new one after the last. */
  next(index: number): void;
};

// Three shapes from the container width (not the viewport): a stacked card on
// a phone, a compact card when there is room for unit/qty/price side by side,
// and a single table-like row (with the description underneath) when wide.
// The row starts with tight number columns, so the name keeps about 14rem
// beside the preview on a 1280px screen, and loosens from 50rem.
// As a card, the number and the ⋯ menu sit in the card's header row instead.
const ROW_GRID = cn(
  "grid grid-cols-2 gap-x-3 gap-y-3",
  "[grid-template-areas:'name_name'_'desc_desc'_'unit_qty'_'price_price'_'tax_amount']",
  "@lg:grid-cols-4 @lg:[grid-template-areas:'name_name_name_name'_'desc_desc_desc_desc'_'unit_qty_price_price'_'tax_tax_amount_amount']",
  "@[40rem]:grid-cols-[1.25rem_minmax(0,1fr)_4.5rem_4.25rem_7.75rem_5.5rem_2.25rem] @[40rem]:gap-x-2 @[40rem]:gap-y-1",
  "@[40rem]:[grid-template-areas:'num_name_unit_qty_price_amount_menu'_'._desc_desc_desc_tax_tax_.']",
  "@[50rem]:grid-cols-[1.25rem_minmax(0,1fr)_4.5rem_5rem_8.5rem_7rem_2.25rem]",
  "@[50rem]:[grid-template-areas:'num_name_unit_qty_price_amount_menu'_'._desc_desc_desc_desc_tax_.']"
);

/** Adds a line to the price list, or updates the product it is there. */
function useSaveToPriceList(): (index: number) => Promise<void> {
  const t = useTranslations("QuoteForm");
  const form = useFormContext<QuoteFormValues>();
  const money = useMoney();
  const { onSessionExpired } = useEditor();
  return async (index) => {
    const { productName, description, unit, unitPrice, isTaxable } = form.getValues(`items.${index}`);
    const name = String(productName ?? "").trim();
    const filled = (value: unknown) => (String(value ?? "").trim() === "" ? undefined : value);
    try {
      const result = await importProductRows([
        {
          row: 1,
          name,
          description: description ?? "",
          // Nothing is taken away from a product that has them.
          unit: filled(unit),
          unitPrice: filled(unitPrice),
          currency: money.currency,
          isTaxable,
        },
      ]);
      if (!result.success) {
        if (result.code === "UNAUTHORIZED") onSessionExpired();
        else toast.error(t(result.code === "VALIDATION" ? "priceList.invalid" : "priceList.failed"));
        return;
      }
      const [{ outcome, oldPrice }] = result.lines;
      const price = toCents(lenientNumber(unitPrice));
      toast.success(
        t(`priceList.${outcome === "new" || outcome === "same" ? outcome : "changed"}`, { name }),
        oldPrice == null
          ? undefined
          : { description: t("priceList.price", { from: money.formatPrice(oldPrice), to: money.formatPrice(price) }) }
      );
    } catch (error) {
      // The proxy answers 401 once the session is gone, so the action throws.
      console.error(error);
      if (browserIsOffline()) toast.error(t("priceList.failed"));
      else onSessionExpired();
    }
  };
}

/** The price list before what past quotes have; null when none of it is from the list. */
function useProductGroups() {
  const t = useTranslations("QuoteForm");
  return (results: ProductOption[]) => {
    const from = (source: ProductOption["source"]) => results.filter((option) => option.source === source);
    const listed = from("list");
    if (listed.length === 0) return null;
    return [
      { title: t("combobox.priceList"), options: listed },
      { title: t("combobox.pastItems"), options: from("past") },
    ].filter(({ options }) => options.length > 0);
  };
}

export function ItemsSection() {
  const t = useTranslations("QuoteForm");
  const form = useFormContext<QuoteFormValues>();
  const { isAdmin } = useViewer();
  const saveToPriceList = useSaveToPriceList();
  const { fields, append, insert, remove, move } = useFieldArray({
    control: form.control,
    name: "items",
  });
  const unitsListId = useId();
  const units = t("items.units")
    .split(",")
    .map((unit) => unit.trim())
    .filter(Boolean);
  const count = fields.length;
  const { reveal } = useEditor();
  // As cards, lines with a name fold to a summary; these are the ones open.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const setOpen = useCallback((id: string, open: boolean) => {
    setOpened((current) => {
      if (current.has(id) === open) return current;
      const next = new Set(current);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  // Save drops untouched rows at the end (Enter in the last price adds one),
  // so they don't block saving with "required" on fields nobody filled in.
  useSubmittingListener(() => {
    const blank = trailingBlankItemIndexes(form.getValues("items"));
    if (blank.length) remove(blank);
  });

  // A frame later the list has re-rendered (a row added, moved or removed);
  // the row is unfolded first, since a folded card hides its fields.
  const focusName = useCallback(
    (index: number) =>
      requestAnimationFrame(() => {
        reveal.emit(`items.${index}.productName`);
        requestAnimationFrame(() =>
          form.setFocus(`items.${index}.productName`, { shouldSelect: true })
        );
      }),
    [form, reveal]
  );

  const add = () => {
    // The new line gets the screen: the filled-in ones fold.
    setOpened(new Set());
    // react-hook-form >= 7.81 re-validates the list after append while it has
    // a list-wide error (totalTooLarge, a server error), which would flag the
    // new blank row "required" at once and hide that error. Save shows it
    // again if it still applies.
    form.clearErrors("items.root" as FieldPath<QuoteFormValues>);
    append(emptyItem(), { shouldFocus: false });
    focusName(count);
  };

  const actions: RowActions = {
    moveUp: (index) => index > 0 && move(index, index - 1),
    moveDown: (index) => index < count - 1 && move(index, index + 1),
    duplicate: (index) => {
      const copy = structuredClone(form.getValues(`items.${index}`)) as QuoteItemFormValues;
      insert(index + 1, copy, { shouldFocus: false });
      focusName(index + 1);
    },
    remove: (index) => {
      if (count <= 1) return;
      const removed = structuredClone(form.getValues(`items.${index}`)) as QuoteItemFormValues;
      remove(index);
      focusName(Math.min(index, count - 2));
      toast(t("items.removed"), {
        description: removed.productName ? String(removed.productName) : undefined,
        action: {
          label: t("items.undo"),
          onClick: () => insert(index, removed, { shouldFocus: false }),
        },
        duration: ACTION_TOAST_DURATION_MS,
      });
    },
    saveToPriceList: isAdmin ? (index) => void saveToPriceList(index) : undefined,
    next: (index) => {
      if (index >= count - 1) add();
      else focusName(index + 1);
    },
  };

  return (
    <div className="@container">
      <datalist id={unitsListId}>
        {units.map((unit) => (
          <option key={unit} value={unit} />
        ))}
      </datalist>

      <div
        aria-hidden="true"
        className={cn(
          ROW_GRID,
          "hidden border-b pb-2 text-xs font-medium text-muted-foreground @[40rem]:grid"
        )}
      >
        <span className="[grid-area:num]">#</span>
        <span className="[grid-area:name]">{t("fields.productName")}</span>
        <span className="[grid-area:unit]">{t("fields.unit")}</span>
        <span className="text-right [grid-area:qty]">{t("fields.quantity")}</span>
        <span className="text-right [grid-area:price]">{t("fields.unitPrice")}</span>
        <span className="text-right [grid-area:amount]">{t("fields.amount")}</span>
      </div>

      <ol className="space-y-3 @[40rem]:space-y-0 @[40rem]:divide-y">
        {fields.map((field, index) => (
          <ItemRow
            key={field.id}
            index={index}
            count={count}
            unitsListId={unitsListId}
            actions={actions}
            open={opened.has(field.id)}
            onOpenChange={(open) => setOpen(field.id, open)}
          />
        ))}
      </ol>

      <ItemsRootError />

      <div className="mt-4 @[40rem]:mt-3">
        <Button type="button" variant="outline" onClick={add} className="h-11 md:h-9">
          {t("items.add")}
        </Button>
      </div>
    </div>
  );
}

function ItemsRootError() {
  const tv = useTranslations("Validation");
  const { errors } = useFormState<QuoteFormValues>({ name: "items" });
  const message = errors.items?.root?.message ?? errors.items?.message;
  if (!message) return null;
  return (
    <FieldError data-form-error="" className="mt-3">
      {tv.has(message) ? tv(message) : message}
    </FieldError>
  );
}

/** Whether the line has a product name; re-renders only when that flips, not on every key. */
function useHasName(index: number): boolean {
  const form = useFormContext<QuoteFormValues>();
  const read = () => String(form.getValues(`items.${index}.productName`) ?? "").trim() !== "";
  return useSyncExternalStore(
    (onChange) => form.subscribe({ formState: { values: true }, callback: onChange }),
    read,
    read
  );
}

function ItemRow({
  index,
  count,
  unitsListId,
  actions,
  open,
  onOpenChange,
}: {
  index: number;
  count: number;
  unitsListId: string;
  actions: RowActions;
  /** The user opened this line (cards only; a blank line is always open). */
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("QuoteForm");
  const form = useFormContext<QuoteFormValues>();
  const money = useMoney();
  const { onSessionExpired, submitting } = useEditor();
  const groupProducts = useProductGroups();
  const n = index + 1;
  const suffix = <span className="sr-only">{t("items.labelSuffix", { n })}</span>;
  const [showDescription, setShowDescription] = useState(
    () => String(form.getValues(`items.${index}.description`) ?? "").trim() !== ""
  );
  // The card header's button: the fold toggle or, when folded, the summary.
  const headRef = useRef<HTMLButtonElement>(null);
  const hasName = useHasName(index);
  const { errors } = useFormState<QuoteFormValues>({ name: `items.${index}` });
  // As a card, a line with a name shows one summary row until it is opened.
  // A line with an error stays open: its message must be visible.
  const folded = hasName && !open && !errors.items?.[index];
  // Hidden only as a card: from 40rem the line is a table row with all its fields.
  const body = cn(ROW_GRID, folded && "hidden @[40rem]:grid");

  useRevealListener((path) => {
    if (path === `items.${index}.description`) setShowDescription(true);
    if (path.startsWith(`items.${index}.`)) onOpenChange(true);
  });

  // Typing in an open line keeps it open once it has a name. Focus alone does
  // not tell: a field tapped before the page has loaded has it already.
  const keepOpen = () => {
    if (!folded) onOpenChange(true);
  };

  // Folding swaps the header's button; focus follows to the new one.
  const fold = (close: boolean) => {
    onOpenChange(!close);
    requestAnimationFrame(() => headRef.current?.focus({ preventScroll: true }));
  };

  const set = <K extends keyof QuoteItemFormValues>(key: K, value: QuoteItemFormValues[K]) =>
    form.setValue(`items.${index}.${key}` as `items.${number}.${K}`, value as never, {
      shouldDirty: true,
      shouldValidate: true,
    });

  // What the product chosen here before had filled in; the next one replaces it.
  const picked = useRef<ProductOption | null>(null);
  const pickProduct = (option: ProductOption) => {
    const before = picked.current;
    picked.current = option;
    set("productName", option.productName);
    const fill = (key: "description" | "unit" | "unitPrice", valueOf: (option: ProductOption) => string | number | null) => {
      const value = valueOf(option);
      const left = before && valueOf(before);
      if (value) set(key, value);
      else if (value === 0) set(key, 0);
      else if (left !== null && String(form.getValues(`items.${index}.${key}`) ?? "") === String(left)) {
        form.setValue(`items.${index}.${key}`, "", { shouldDirty: true });
      }
    };
    fill("description", (from) => from.description);
    fill("unit", (from) => from.unit);
    fill("unitPrice", (from) => (from.unitPrice === null ? null : fromCents(from.unitPrice)));
    set("isTaxable", option.isTaxable);
    setShowDescription(String(form.getValues(`items.${index}.description`) ?? "").trim() !== "");
    requestAnimationFrame(() =>
      form.setFocus(`items.${index}.quantity`, { shouldSelect: true })
    );
  };

  const onPriceKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    actions.next(index);
  };

  return (
    <li
      onFocus={keepOpen}
      onInput={keepOpen}
      className="rounded-lg border bg-muted/30 p-3 dark:bg-background/40 @[40rem]:rounded-none @[40rem]:border-0 @[40rem]:bg-transparent @[40rem]:dark:bg-transparent @[40rem]:px-0 @[40rem]:py-3"
    >
      {/* The card's header: the folded summary, or the number as a fold button. */}
      <div className={cn("flex items-center gap-1 @[40rem]:hidden", !folded && "mb-3")}>
        {folded ? (
          <ItemSummary index={index} n={n} buttonRef={headRef} onOpen={() => fold(false)} />
        ) : hasName ? (
          <button
            ref={headRef}
            type="button"
            aria-expanded="true"
            onClick={() => fold(true)}
            className={HEAD}
          >
            <ItemNumber n={n} />
            <span className="text-sm font-medium">{t("items.item", { n })}</span>
            <ChevronUp aria-hidden="true" className="size-4 text-muted-foreground" />
          </button>
        ) : (
          // Nothing to fold to yet: a line without a name is just its fields.
          <div className={HEAD}>
            <ItemNumber n={n} />
            <span className="text-sm font-medium">{t("items.item", { n })}</span>
          </div>
        )}
        <RowMenu index={index} count={count} actions={actions} className="-my-1 -mr-1" />
      </div>

      <div className={body}>
      <div className="hidden min-h-9 items-start pt-2 text-sm font-medium tabular-nums text-muted-foreground [grid-area:num] @[40rem]:flex">
        <span aria-hidden="true">{n}</span>
        <span className="sr-only">{t("items.item", { n })}</span>
      </div>

      <FormField
        control={form.control}
        name={`items.${index}.productName`}
        render={({ field }) => (
          <FormItem className="min-w-0 [grid-area:name]">
            <FormLabel className="@[40rem]:sr-only">
              {t("fields.productName")}
              {suffix}
              <RequiredMark />
            </FormLabel>
            <FormControl>
              <AsyncCombobox<ProductOption>
                // Prices belong to a currency: forget the ones already loaded.
                key={money.currency}
                ref={field.ref}
                name={field.name}
                value={String(field.value ?? "")}
                onValueChange={field.onChange}
                onBlur={field.onBlur}
                onPick={pickProduct}
                search={(query) => searchProducts(query, money.currency)}
                minChars={0}
                getKey={(option) => JSON.stringify([option.source, option.productName, option.description])}
                groupResults={groupProducts}
                onSessionError={onSessionExpired}
                cancelOn={submitting}
                aria-required="true"
                className={fieldClass}
                popupClassName="sm:right-auto sm:w-[max(100%,24rem)]"
                labels={{
                  searching: t("combobox.searching"),
                  empty: t("combobox.noProducts"),
                  error: t("combobox.error"),
                  offline: t("combobox.offline"),
                  results: (resultCount) => t("combobox.results", { count: resultCount }),
                  listbox: t("combobox.products"),
                  browse: {
                    title: t("combobox.recentProducts"),
                    empty: t("combobox.noRecentProducts"),
                    toggle: t("combobox.showProducts"),
                  },
                }}
                renderOption={(option, query) => (
                  <>
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate font-medium">
                        <Highlight text={option.productName} query={query} />
                      </span>
                      {option.unitPrice === null ? null : (
                        <span className="money shrink-0 text-xs text-muted-foreground">
                          {money.formatPrice(option.unitPrice)}
                          {option.unit ? ` / ${option.unit}` : ""}
                        </span>
                      )}
                    </span>
                    {option.description && (
                      <span className="truncate text-xs text-muted-foreground">
                        <Highlight text={option.description} query={query} />
                      </span>
                    )}
                  </>
                )}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      <div className="min-w-0 [grid-area:desc]">
        {showDescription ? (
          <FormField
            control={form.control}
            name={`items.${index}.description`}
            render={({ field }) => (
              <FormItem className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <FormLabel className="text-xs text-muted-foreground">
                    {t("fields.description")}
                    {suffix}
                  </FormLabel>
                  <button
                    type="button"
                    onClick={() => {
                      set("description", "");
                      setShowDescription(false);
                    }}
                    className="relative -my-1 inline-flex items-center rounded-md px-1.5 py-1 text-xs text-muted-foreground after:absolute after:-inset-x-1 after:-inset-y-2.5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {t("items.removeDescription")}
                  </button>
                </div>
                <FormControl>
                  <Textarea
                    {...field}
                    value={field.value ?? ""}
                    rows={2}
                    placeholder={t("placeholders.description")}
                    className="min-h-[3.75rem] resize-y bg-background [field-sizing:content]"
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setShowDescription(true);
              requestAnimationFrame(() => form.setFocus(`items.${index}.description`));
            }}
            className="-ml-2 h-11 px-2 text-primary hover:text-primary md:h-8"
          >
            {t("items.addDescription")}
            {suffix}
          </Button>
        )}
      </div>

      <FormField
        control={form.control}
        name={`items.${index}.unit`}
        render={({ field }) => (
          <FormItem className="min-w-0 [grid-area:unit]">
            <FormLabel className="@[40rem]:sr-only">
              {t("fields.unit")}
              {suffix}
            </FormLabel>
            <FormControl>
              <Input
                {...field}
                value={field.value ?? ""}
                list={unitsListId}
                maxLength={20}
                autoComplete="off"
                placeholder={t("placeholders.unit")}
                // The list opens without its arrow, whose space cuts "hour" off in the narrow column.
                className={cn(fieldClass, "bg-background @[40rem]:[&::-webkit-calendar-picker-indicator]:!hidden")}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        control={form.control}
        name={`items.${index}.quantity`}
        render={({ field }) => (
          <FormItem className="min-w-0 [grid-area:qty]">
            <FormLabel className="@[40rem]:sr-only">
              {t("fields.quantity")}
              {suffix}
              <RequiredMark />
            </FormLabel>
            <FormControl>
              <Input
                {...decimalInputProps(field)}
                aria-required="true"
                className={cn(fieldClass, "bg-background tabular-nums @[40rem]:text-right")}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        control={form.control}
        name={`items.${index}.unitPrice`}
        render={({ field }) => (
          <FormItem className="min-w-0 [grid-area:price]">
            <FormLabel className="@[40rem]:sr-only">
              {t("fields.unitPrice")}
              {suffix}
              <RequiredMark />
            </FormLabel>
            <AdornedInput prefix={money.symbol}>
              {(adorned) => (
                <FormControl>
                  <Input
                    {...decimalInputProps(field)}
                    aria-required="true"
                    enterKeyHint={index === count - 1 ? "done" : "next"}
                    onKeyDown={onPriceKeyDown}
                    className={cn(fieldClass, adorned, "bg-background @[40rem]:text-right")}
                  />
                </FormControl>
              )}
            </AdornedInput>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        control={form.control}
        name={`items.${index}.isTaxable`}
        render={({ field }) => (
          <FormItem className="flex min-h-11 items-center gap-2 space-y-0 [grid-area:tax] md:min-h-8 @[40rem]:justify-self-end">
            <FormControl>
              <Switch
                ref={field.ref}
                name={field.name}
                checked={field.value ?? true}
                onCheckedChange={field.onChange}
                onBlur={field.onBlur}
                // 44px-tall touch target around the 20px track.
                className="relative after:absolute after:-inset-x-1 after:-inset-y-3"
              />
            </FormControl>
            <FormLabel className="cursor-pointer text-sm font-normal text-muted-foreground">
              {t("fields.taxable")}
              {suffix}
            </FormLabel>
          </FormItem>
        )}
      />

      <div className="flex min-h-11 min-w-0 flex-wrap items-center justify-end gap-x-2 text-right [grid-area:amount] md:min-h-8 @[40rem]:min-h-9 @[40rem]:items-start @[40rem]:pt-2">
        <span className="text-sm text-muted-foreground @[40rem]:sr-only">{t("fields.amount")}</span>
        <LineAmount index={index} />
      </div>

      <RowMenu
        index={index}
        count={count}
        actions={actions}
        className="hidden justify-self-end [grid-area:menu] @[40rem]:block"
      />
      </div>
    </li>
  );
}

// The card header's left part: at least a 44px touch row.
const HEAD =
  "-my-1 flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring";

function ItemNumber({ n }: { n: number }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold tabular-nums text-primary"
    >
      {n}
    </span>
  );
}

/** A folded card: the line's name, "2 pc × $68,000" and its amount; a tap opens it. */
function ItemSummary({
  index,
  n,
  buttonRef,
  onOpen,
}: {
  index: number;
  n: number;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onOpen: () => void;
}) {
  const t = useTranslations("QuoteForm");
  const money = useMoney();
  const [name, quantity, unit, unitPrice] = useWatch<QuoteFormValues>({
    name: [
      `items.${index}.productName`,
      `items.${index}.quantity`,
      `items.${index}.unit`,
      `items.${index}.unitPrice`,
    ],
  }) as [unknown, unknown, unknown, unknown];
  const quantityText = [String(quantity ?? "").trim(), String(unit ?? "").trim()].filter(Boolean).join(" ");

  return (
    <button
      ref={buttonRef}
      type="button"
      aria-expanded="false"
      aria-label={t("items.open", { n, name: String(name ?? "") })}
      onClick={onOpen}
      className={HEAD}
    >
      <ItemNumber n={n} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{String(name ?? "")}</span>
        <span className="block truncate text-xs tabular-nums text-muted-foreground">
          {quantityText} × {money.format(toCents(lenientNumber(unitPrice)))}
        </span>
      </span>
      <LineAmount index={index} />
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** ⋯ menu of a line: move, duplicate, save to the price list, remove. */
function RowMenu({
  index,
  count,
  actions,
  className,
}: {
  index: number;
  count: number;
  actions: RowActions;
  className?: string;
}) {
  const t = useTranslations("QuoteForm");
  const hasName = useHasName(index);
  const keepMenuFocus = useRef(true);
  // Duplicate and Remove move focus to a line themselves.
  const menuAction = (run: () => void, moveFocus = false) => () => {
    keepMenuFocus.current = !moveFocus;
    run();
  };

  return (
    <div className={className}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("items.menu", { n: index + 1 })}
            className="size-11 text-muted-foreground md:size-9"
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-44"
          onCloseAutoFocus={(event) => {
            if (!keepMenuFocus.current) event.preventDefault();
            keepMenuFocus.current = true;
          }}
        >
          <DropdownMenuItem disabled={index === 0} onSelect={menuAction(() => actions.moveUp(index))}>
            <ArrowUp aria-hidden="true" />
            {t("items.moveUp")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={index === count - 1}
            onSelect={menuAction(() => actions.moveDown(index))}
          >
            <ArrowDown aria-hidden="true" />
            {t("items.moveDown")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={menuAction(() => actions.duplicate(index), true)}>
            <Copy aria-hidden="true" />
            {t("items.duplicate")}
          </DropdownMenuItem>
          {actions.saveToPriceList ? (
            <DropdownMenuItem disabled={!hasName} onSelect={menuAction(() => actions.saveToPriceList?.(index))}>
              <Tag aria-hidden="true" />
              {t("priceList.save")}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={count <= 1}
            onSelect={menuAction(() => actions.remove(index), true)}
            className="text-destructive focus:bg-destructive/10 focus:text-destructive"
          >
            <Trash2 aria-hidden="true" />
            {t("items.remove")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Own useWatch, so typing in one line re-renders only this figure. */
function LineAmount({ index }: { index: number }) {
  const money = useMoney();
  const [quantity, unitPrice] = useWatch<QuoteFormValues>({
    name: [`items.${index}.quantity`, `items.${index}.unitPrice`],
  }) as [unknown, unknown];
  const amount = lineAmount(lenientNumber(quantity), toCents(lenientNumber(unitPrice)), money.step);
  return <WrappingMoney value={money.format(amount)} className="min-w-0 text-sm font-semibold" />;
}
