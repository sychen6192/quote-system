"use client";

import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { importProductRows, previewProductRows } from "@/actions/products";
import { CurrencyItems } from "@/components/app-shell/currency-picker";
import { DownloadLink } from "@/components/app-shell/download-link";
import { useSession } from "@/components/app-shell/session";
import { useAppConfig } from "@/components/providers/app-config-provider";
import { AdornedInput, fieldClass } from "@/components/quote-form/field-bits";
import { toNumberOrNaN } from "@/components/quote-form/form-model";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatPrice, quoteMoney, toBasisPoints, toCents } from "@/lib/money";
import {
  PRODUCT_COLUMNS,
  readLayout,
  readProducts,
  tableWidth,
  type ColumnMap,
  type ProductColumn,
  type TableLayout,
} from "@/lib/product-import";
import { hasAtMostDecimals } from "@/lib/schemas/fields";
import { MAX_IMPORT_ROWS, type ProductImportRow } from "@/lib/schemas/product";
import {
  decodeText,
  isLegacyWorkbook,
  isText,
  isXlsx,
  parseText,
  readXlsx,
  type Sheet,
} from "@/lib/spreadsheet";
import { cn } from "@/lib/utils";
import type { ImportLine } from "@/services/price-list";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Below what a server action takes (next.config.ts, bodySizeLimit). */
const MAX_REQUEST_BYTES = 1_800_000;
/** Lines listed before importing; the counts cover all of them. */
const MAX_LISTED = 200;
const NO_ROWS: ProductImportRow[] = [];

type Callbacks = { onImported: () => void; onClose: () => void };

/** Imports a table from a spreadsheet: choose or paste it, check what was read, save. */
export function ImportDialog(callbacks: Callbacks) {
  const t = useTranslations("Products.import");
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [current, setCurrent] = useState(0);
  const [saving, setSaving] = useState(false);

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && callbacks.onClose()}>
      <DialogContent aria-describedby={undefined} className="gap-5 sm:max-w-2xl">
        <DialogHeader className="text-left">
          <DialogTitle className="pr-8">{t("title")}</DialogTitle>
        </DialogHeader>
        {sheets ? (
          <Review
            key={current}
            sheets={sheets}
            current={current}
            onSheetChange={setCurrent}
            onBack={() => {
              setSheets(null);
              setCurrent(0);
            }}
            saving={saving}
            onSavingChange={setSaving}
            {...callbacks}
          />
        ) : (
          <Source onRead={setSheets} onClose={callbacks.onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

// --- Choosing or pasting the table -------------------------------------------

type ReadError = "fileTooLarge" | "legacyFile" | "unreadableFile" | "emptyFile" | "emptyText";

async function readFile(file: File, chinese: boolean): Promise<Sheet[] | ReadError> {
  if (file.size > MAX_FILE_BYTES) return "fileTooLarge";
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isLegacyWorkbook(bytes)) return "legacyFile";
    const xlsx = isXlsx(bytes);
    if (!xlsx && !isText(bytes)) return "unreadableFile";
    const sheets = xlsx
      ? await readXlsx(bytes)
      : [{ name: "", rows: parseText(decodeText(bytes, chinese ? "big5" : "windows-1252")) }];
    return sheets.some(({ rows }) => rows.length > 0) ? sheets : "emptyFile";
  } catch (error) {
    console.error(error);
    return "unreadableFile";
  }
}

function Source({ onRead, onClose }: { onRead: (sheets: Sheet[]) => void; onClose: () => void }) {
  const t = useTranslations("Products.import");
  const tCommon = useTranslations("Common");
  const locale = useLocale();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<ReadError | null>(null);
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);

  const take = async (file: File | undefined) => {
    if (!file || reading) return;
    setError(null);
    setReading(true);
    const chinese = [locale, ...navigator.languages].some((language) => language.startsWith("zh"));
    const result = await readFile(file, chinese);
    setReading(false);
    if (typeof result === "string") setError(result);
    else onRead(result);
  };

  const takeText = (pasted: string) => {
    const rows = parseText(pasted);
    if (rows.length > 0) onRead([{ name: "", rows }]);
    else setError("emptyText");
  };

  const drag = (over: boolean) => (event: DragEvent) => {
    event.preventDefault();
    setDragging(over);
  };

  return (
    <>
      <div className="space-y-5">
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            onDragEnter={drag(true)}
            onDragOver={drag(true)}
            onDragLeave={drag(false)}
            onDrop={(event) => {
              drag(false)(event);
              void take(event.dataTransfer.files?.[0]);
            }}
            disabled={reading}
            aria-describedby={error ? `${id}-error` : undefined}
            className={cn(
              "flex min-h-24 w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-progress",
              dragging ? "border-primary bg-primary/5" : "hover:border-foreground/30 hover:bg-muted/50"
            )}
          >
            <span className="flex items-center gap-2 font-medium">
              {reading ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
              {t("choose")}
            </span>
            <span className="hidden text-xs text-muted-foreground md:inline">{t("drop")}</span>
          </button>
          <input
            ref={inputRef}
            type="file"
            aria-label={t("choose")}
            accept=".xlsx,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              // The same file again, once it has been corrected.
              event.target.value = "";
              void take(file);
            }}
          />
          <FieldError id={`${id}-error`}>{error ? t(`errors.${error}`) : null}</FieldError>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-text`}>{t("paste")}</Label>
          <Textarea
            id={`${id}-text`}
            rows={4}
            value={text}
            placeholder={t("pasteExample").replace(/\|/g, "\t")}
            spellCheck={false}
            className="whitespace-pre font-mono text-sm [tab-size:12]"
            onChange={(event) => setText(event.target.value)}
            onPaste={(event) => {
              const pasted = event.clipboardData.getData("text/plain");
              // Cells: nothing is left to be typed. Other text may be a part of one.
              if (text.trim() || !/[\t\n]/.test(pasted)) return;
              event.preventDefault();
              takeText(pasted);
            }}
          />
        </div>
        <p className="text-sm">
          <DownloadLink
            href={`/api/export/products?example=1&lang=${encodeURIComponent(locale)}`}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {t("example")}
          </DownloadLink>
        </p>
      </div>
      <DialogFooter className="gap-2 sm:space-x-0">
        <Button variant="outline" className="h-11 md:h-9" onClick={onClose}>
          {tCommon("cancel")}
        </Button>
        <Button className="h-11 md:h-9" disabled={!text.trim()} onClick={() => takeText(text)}>
          {t("continue")}
        </Button>
      </DialogFooter>
    </>
  );
}

// --- Checking what was read --------------------------------------------------

type Check = { rows: ProductImportRow[]; lines: ImportLine[] | null };

const COUNTED = ["new", "changed", "same"] as const;
type Counted = (typeof COUNTED)[number];

function countOutcomes(lines: ImportLine[]): Record<Counted, number> {
  const count = (outcome: Counted) => lines.filter((line) => line.outcome === outcome).length;
  return { new: count("new"), changed: count("changed"), same: count("same") };
}

function Review({
  sheets,
  current,
  onSheetChange,
  onBack,
  saving,
  onSavingChange,
  onImported,
  onClose,
}: {
  sheets: Sheet[];
  current: number;
  onSheetChange: (index: number) => void;
  onBack: () => void;
  saving: boolean;
  onSavingChange: (saving: boolean) => void;
} & Callbacks) {
  const t = useTranslations("Products.import");
  const tProducts = useTranslations("Products");
  const session = useSession();
  const id = useId();
  const { currency: configured, defaultTaxRate } = useAppConfig();
  const [layout] = useState(() => readLayout(sheets[current].rows, configured));
  const [columns, setColumns] = useState(layout.columns);
  const [priceOpen, setPriceOpen] = useState(layout.priceUnclear);
  // Prices are what the table says they are, until the user says otherwise.
  const [chosen, setChosen] = useState<{ currency?: string; withTax?: boolean; taxRate?: string; multiply?: boolean }>({});
  const priceColumn = columns.unitPrice ?? -1;
  const currency = chosen.currency ?? layout.currencies[priceColumn] ?? configured;
  // A list may have been taxed elsewhere, at another rate than ours.
  const taxRateText = chosen.taxRate ?? String(layout.taxRates[priceColumn] ?? defaultTaxRate);
  const taxRate = toNumberOrNaN(taxRateText);
  const {
    rows: read,
    problems,
    saysWithTax,
    scale,
  } = useMemo(
    () =>
      columns.name === null || priceOpen
        ? { rows: NO_ROWS, problems: [], saysWithTax: false, scale: 1 }
        : readProducts(layout, columns, {
            currency,
            taxRateBp: defaultTaxRate > 0 ? toBasisPoints(taxRate) : 0,
            withTax: chosen.withTax,
            multiply: chosen.multiply,
          }),
    [layout, columns, priceOpen, currency, defaultTaxRate, taxRate, chosen.withTax, chosen.multiply]
  );
  const taxTakenOut = chosen.withTax ?? saysWithTax;
  const taxRateOpen =
    columns.unitPrice !== null &&
    defaultTaxRate > 0 &&
    taxTakenOut &&
    !(taxRate >= 0 && taxRate <= 100 && hasAtMostDecimals(taxRate, 2));
  const rows = taxRateOpen ? NO_ROWS : read;
  const tooMany = useMemo(
    () => rows.length > MAX_IMPORT_ROWS || new Blob([JSON.stringify(rows)]).size > MAX_REQUEST_BYTES,
    [rows]
  );

  // What the price list has already is for the server to say.
  const [check, setCheck] = useState<Check | null>(null);
  const sessionExpired = useEffectEvent(session.sessionExpired);
  const actionThrew = useEffectEvent(session.actionThrew);
  useEffect(() => {
    if (rows.length === 0 || tooMany) return;
    let stale = false;
    previewProductRows(rows).then(
      (result) => {
        if (stale) return;
        if (!result.success && result.code === "UNAUTHORIZED") sessionExpired();
        else setCheck({ rows, lines: result.success ? result.lines : null });
      },
      (error) => {
        if (stale) return;
        setCheck({ rows, lines: null });
        void actionThrew(error);
      }
    );
    return () => {
      stale = true;
    };
  }, [rows, tooMany]);
  const checked = check?.rows === rows ? check : null;
  const lines = checked?.lines ?? null;
  const { new: added, changed, same } = countOutcomes(lines ?? []);
  const leftOut = problems.length + (lines ? lines.length - added - changed - same : 0);

  /** "128 new, 3 unchanged": only what there is. */
  const describe = (counts: Record<Counted, number>) =>
    COUNTED.filter((outcome) => counts[outcome] > 0)
      .map((outcome) => t(`counts.${outcome}`, { count: counts[outcome] }))
      .join(t("counts.separator"));

  const choose = (column: ProductColumn, index: number | null) => {
    if (column === "unitPrice") setPriceOpen(false);
    if (column === "unitPrice" && index !== null) {
      // What another column says of its prices goes before what was chosen for the one before.
      setChosen((before) => ({
        currency: layout.currencies[index] ? undefined : before.currency,
        withTax: layout.withTax[index] === null ? before.withTax : undefined,
        taxRate: layout.taxRates[index] === null ? before.taxRate : undefined,
      }));
    }
    setColumns((before) => {
      const next = { ...before };
      // A column of the table is one thing only.
      for (const other of PRODUCT_COLUMNS) if (index !== null && next[other] === index) next[other] = null;
      next[column] = index;
      return next;
    });
  };

  const submit = async () => {
    onSavingChange(true);
    try {
      const result = await importProductRows(rows);
      if (result.success) {
        toast.success(t("done", { counts: describe({ ...countOutcomes(result.lines), same: 0 }) }));
        onImported();
        onClose();
      } else if (result.code === "UNAUTHORIZED") {
        session.sessionExpired();
      } else {
        toast.error(tProducts(result.code === "FORBIDDEN" ? "adminsOnly" : "failed"));
      }
    } catch (error) {
      await session.actionThrew(error);
    } finally {
      onSavingChange(false);
    }
  };

  const status = (): ReactNode => {
    if (columns.name === null) return t("chooseName");
    if (priceOpen) return t("choosePrice");
    if (taxRateOpen) return t("taxRateRange");
    if (tooMany) return t("tooMany", { max: MAX_IMPORT_ROWS });
    if (rows.length === 0) return t("nothing");
    if (!checked) {
      return (
        <span className="flex items-center gap-2 text-muted-foreground">
          <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          {t("checking")}
        </span>
      );
    }
    return lines ? describe({ new: added, changed, same }) || t("nothing") : tProducts("failed");
  };

  return (
    <>
      <div className="min-w-0 space-y-5">
        <ColumnFields
          sheets={sheets}
          current={current}
          onSheetChange={onSheetChange}
          layout={layout}
          columns={columns}
          priceOpen={priceOpen}
          onChoose={choose}
          currency={currency}
          onCurrencyChange={(next) => setChosen((before) => ({ ...before, currency: next }))}
          disabled={saving}
        />
        {columns.unitPrice !== null && (scale > 1 || defaultTaxRate > 0) ? (
          <div className="space-y-1">
            {scale > 1 ? (
              <div className="flex min-h-11 items-center gap-3 md:min-h-9">
                <Switch
                  id={`${id}-multiply`}
                  checked={chosen.multiply ?? true}
                  onCheckedChange={(multiply) => setChosen((before) => ({ ...before, multiply }))}
                  disabled={saving}
                />
                <Label htmlFor={`${id}-multiply`} className="font-normal leading-snug">
                  {t("multiply", { scale })}
                </Label>
              </div>
            ) : null}
            {defaultTaxRate > 0 ? (
              <div className="flex min-h-11 items-center gap-3 md:min-h-9">
                <Switch
                  id={`${id}-tax`}
                  checked={taxTakenOut}
                  onCheckedChange={(withTax) => setChosen((before) => ({ ...before, withTax }))}
                  disabled={saving}
                />
                <Label htmlFor={`${id}-tax`} className="font-normal leading-snug">
                  {t("withTax")}
                </Label>
                {taxTakenOut ? (
                  <AdornedInput suffix="%" className="w-20 shrink-0">
                    {(adorned) => (
                      <Input
                        aria-label={t("taxRate")}
                        aria-invalid={taxRateOpen || undefined}
                        inputMode="decimal"
                        autoComplete="off"
                        value={taxRateText}
                        onChange={(event) => setChosen((before) => ({ ...before, taxRate: event.target.value }))}
                        onFocus={(event) => event.currentTarget.select()}
                        disabled={saving}
                        className={cn(fieldClass, adorned, "text-right")}
                      />
                    )}
                  </AdornedInput>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="space-y-3">
          <div role="status" className="space-y-1 text-sm">
            <p className="font-medium">{status()}</p>
            {columns.name !== null && leftOut > 0 ? (
              <p className="text-warning">{t("leftOut", { count: leftOut })}</p>
            ) : null}
          </div>
          <Lines rows={rows} problems={problems} lines={lines} />
        </div>
      </div>
      <DialogFooter className="gap-2 sm:justify-between sm:space-x-0">
        <Button variant="outline" className="h-11 md:h-9" disabled={saving} onClick={onBack}>
          {t("back")}
        </Button>
        <Button className="h-11 md:h-9" disabled={saving || added + changed === 0} onClick={() => void submit()}>
          {saving ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {added + changed > 0 ? t("submit", { count: added + changed }) : t("submitNone")}
        </Button>
      </DialogFooter>
    </>
  );
}

const NONE = "none";

/** Which column is what, as far as it could be found out, for the user to correct. */
function ColumnFields({
  sheets,
  current,
  onSheetChange,
  layout,
  columns,
  priceOpen,
  onChoose,
  currency,
  onCurrencyChange,
  disabled,
}: {
  sheets: Sheet[];
  current: number;
  onSheetChange: (index: number) => void;
  layout: TableLayout;
  columns: ColumnMap;
  /** the price is unclear, and the user has not said which one it is */
  priceOpen: boolean;
  onChoose: (column: ProductColumn, index: number | null) => void;
  currency: string;
  onCurrencyChange: (currency: string) => void;
  disabled: boolean;
}) {
  const t = useTranslations("Products.import");
  const tFields = useTranslations("Products.fields");
  const id = useId();
  const width = tableWidth(layout);
  const titles = Array.from({ length: width }, (_, index) => layout.titles?.cells[index]?.trim().replace(/\s+/g, " "));
  // A title, or else the number of the column with something out of it.
  const options = titles.map((title, index) => {
    if (title && titles.indexOf(title) === titles.lastIndexOf(title)) return title;
    const sample = title || layout.products.find(({ cells }) => cells[index]?.trim())?.cells[index].trim();
    return sample ? t("columnLike", { n: index + 1, sample }) : t("column", { n: index + 1 });
  });
  const isOpen = (column: ProductColumn) =>
    (column === "name" && columns.name === null) || (column === "unitPrice" && priceOpen);
  const columnItems = options.map((label, index) => (
    <SelectItem key={index} value={String(index)} textValue={label} className="min-h-11 md:min-h-8">
      <span className="line-clamp-1">{label}</span>
    </SelectItem>
  ));
  const field = (key: string, label: string, select: ReactNode) => (
    <div key={key} className="min-w-0 space-y-1.5">
      <Label htmlFor={`${id}-${key}`} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {select}
    </div>
  );
  const contentClass = "max-h-[min(24rem,var(--radix-select-content-available-height))] max-w-[min(24rem,calc(100vw-2rem))]";

  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
      {sheets.length > 1 ? (
        <div className="col-span-full">
          {field(
            "sheet",
            t("sheet"),
            <Select value={String(current)} onValueChange={(value) => onSheetChange(Number(value))} disabled={disabled}>
              <SelectTrigger id={`${id}-sheet`} className={fieldClass}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={contentClass}>
                {sheets.map(({ name }, index) => (
                  <SelectItem key={index} value={String(index)} className="min-h-11 md:min-h-8">
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      ) : null}
      {PRODUCT_COLUMNS.map((column) =>
        column === "currency"
          ? field(
              column,
              tFields("currency"),
              <Select
                value={columns.currency === null ? currency : String(columns.currency)}
                onValueChange={(value) => {
                  const index = /^\d+$/.test(value) ? Number(value) : null;
                  onChoose("currency", index);
                  if (index === null) onCurrencyChange(value);
                }}
                disabled={disabled}
              >
                <SelectTrigger id={`${id}-${column}`} className={fieldClass}>
                  <SelectValue>{columns.currency === null ? currency : options[columns.currency]}</SelectValue>
                </SelectTrigger>
                <SelectContent className={contentClass}>
                  <SelectGroup>
                    <SelectLabel>{t("fromColumn")}</SelectLabel>
                    {columnItems}
                  </SelectGroup>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel>{t("allIn")}</SelectLabel>
                    <CurrencyItems current={currency} />
                  </SelectGroup>
                </SelectContent>
              </Select>
            )
          : field(
              column,
              tFields(column),
              <Select
                value={isOpen(column) ? "" : columns[column] === null ? NONE : String(columns[column])}
                onValueChange={(value) => onChoose(column, value === NONE ? null : Number(value))}
                disabled={disabled}
              >
                <SelectTrigger
                  id={`${id}-${column}`}
                  aria-invalid={isOpen(column) || undefined}
                  className={cn(fieldClass, columns[column] === null && "text-muted-foreground")}
                >
                  <SelectValue placeholder={t("choosePlaceholder")} />
                </SelectTrigger>
                <SelectContent className={contentClass}>
                  {column === "name" ? null : (
                    <SelectItem value={NONE} className="min-h-11 text-muted-foreground md:min-h-8">
                      {t("noColumn")}
                    </SelectItem>
                  )}
                  {columnItems}
                </SelectContent>
              </Select>
            )
      )}
    </div>
  );
}

const ORDER = { problem: 0, changed: 1, new: 2, same: 3 } as const;

/** The lines as they would be saved: what is left out first, then what changes. */
function Lines({
  rows,
  problems,
  lines,
}: {
  rows: ProductImportRow[];
  problems: ReturnType<typeof readProducts>["problems"];
  lines: ImportLine[] | null;
}) {
  const t = useTranslations("Products.import");
  const { currency, currencyLocale, fractionDigits } = useAppConfig();
  const configured = { currency, currencyLocale, fractionDigits };
  const entries = [
    ...problems.map((entry) => ({ ...entry, kind: "problem" as const, product: null, line: undefined })),
    ...rows.map((product, index) => {
      const line = lines?.[index];
      const problem = line?.outcome === "duplicate" || line?.outcome === "ambiguous" ? line.outcome : null;
      return {
        row: product.row,
        name: product.name,
        kind: problem ? ("problem" as const) : ((line?.outcome ?? "new") as "new" | "changed" | "same"),
        problem,
        value: undefined,
        product,
        line,
      };
    }),
  ].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.row - b.row);
  if (entries.length === 0) return null;

  return (
    <div
      // Focusable, so that the keyboard can scroll it.
      tabIndex={0}
      role="region"
      aria-label={t("lines")}
      className="max-h-[min(20rem,45dvh)] overflow-y-auto overscroll-contain rounded-lg border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ul className="divide-y text-sm">
        {entries.slice(0, MAX_LISTED).map(({ row, name, kind, problem, value, product, line }, index) => {
          const price = (cents: number) => formatPrice(cents, quoteMoney(product?.currency, configured));
          const details = [product?.description, product?.unit].filter(Boolean).join(" · ");
          return (
            <li key={index} className="flex items-start justify-between gap-4 px-3 py-2">
              <div className="min-w-0">
                <p className={cn("truncate", kind === "problem" || kind === "same" ? "text-muted-foreground" : "font-medium")}>
                  {name || "—"}
                </p>
                {kind === "problem" ? (
                  <p className="break-words text-xs text-warning">
                    {t("rowProblem", { row, problem: t(`problems.${problem ?? "duplicate"}`, { value: value ?? "none" }) })}
                  </p>
                ) : details ? (
                  <p className="truncate text-xs text-muted-foreground">{details}</p>
                ) : null}
              </div>
              {kind === "problem" ? null : (
                <div className="shrink-0 text-right">
                  <p className="money">
                    {line?.oldPrice != null ? (
                      <s className="mr-1.5 text-xs text-muted-foreground">{price(line.oldPrice)}</s>
                    ) : null}
                    {product?.unitPrice == null ? "—" : price(toCents(product.unitPrice))}
                  </p>
                  {line ? (
                    <p className={cn("text-xs", kind === "same" ? "text-muted-foreground" : kind === "new" ? "text-success" : "text-info")}>
                      {t(`outcomes.${kind}`)}
                    </p>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {entries.length > MAX_LISTED ? (
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">
          {t("more", { count: entries.length - MAX_LISTED })}
        </p>
      ) : null}
    </div>
  );
}
