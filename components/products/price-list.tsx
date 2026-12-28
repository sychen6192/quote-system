"use client";

import { useRef, useState, type RefObject } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Copy, Download, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { removeProduct, saveProduct } from "@/actions/products";
import type { ActionResult } from "@/actions/types";
import { DownloadLink } from "@/components/app-shell/download-link";
import { EmptyState } from "@/components/app-shell/empty-state";
import { ListQueryProvider, ListResults, ListSearchInput } from "@/components/app-shell/list-query";
import { PageHeader } from "@/components/app-shell/page-header";
import { reloadForSignIn } from "@/components/app-shell/session";
import { PaginationControls } from "@/components/pagination-controls";
import { useAppConfig } from "@/components/providers/app-config-provider";
import { useViewer } from "@/components/providers/viewer-provider";
import { browserIsOffline } from "@/components/quote-form/search-runner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ACTION_TOAST_DURATION_MS } from "@/components/ui/toast-layer";
import { formatPrice, fromCents, quoteMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Link } from "@/navigation";
import type { PriceList as PriceListPage, Product } from "@/services/price-list";
import { ClearListDialog } from "./clear-list-dialog";
import { ImportDialog } from "./import-dialog";
import { ProductDialog, type ProductDraft } from "./product-dialog";

const MENU_ITEM = "min-h-10 cursor-pointer gap-2.5 md:min-h-8";
const DESTRUCTIVE = "text-destructive focus:bg-destructive/10 focus:text-destructive";

type FocusRef = RefObject<HTMLButtonElement | null>;

type RowActions = {
  edit: (product: Product, returnFocusRef?: FocusRef) => void;
  copy: (product: Product, returnFocusRef: FocusRef) => void;
  remove: (product: Product) => void;
};

function useProductPrice() {
  const { currency, currencyLocale, fractionDigits } = useAppConfig();
  return ({ unitPrice, currency: own }: Product) =>
    unitPrice === null
      ? null
      : formatPrice(unitPrice, quoteMoney(own, { currency, currencyLocale, fractionDigits }));
}

/** The product's name; for administrators a button over the whole row that opens it. */
function ProductName({ product, actions }: { product: Product; actions: RowActions | null }) {
  const { name, description } = product;
  return (
    <>
      {actions ? (
        <button
          type="button"
          onClick={() => actions.edit(product)}
          aria-haspopup="dialog"
          className="block max-w-full truncate text-left font-medium text-foreground outline-none after:absolute after:inset-0 after:content-[''] group-hover:text-primary"
          title={name}
        >
          {name}
        </button>
      ) : (
        <span title={name} className="block truncate font-medium text-foreground">
          {name}
        </span>
      )}
      {description ? (
        <span title={description} className="block truncate text-xs text-muted-foreground">
          {description}
        </span>
      ) : null}
    </>
  );
}

function ProductMenu({ product, actions, className }: { product: Product; actions: RowActions; className?: string }) {
  const t = useTranslations("Products");
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    // Non-modal: the form opens as the menu closes.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          variant="ghost"
          size="icon"
          aria-label={t("actionsFor", { name: product.name })}
          className={cn(
            "relative z-10 h-11 w-11 text-muted-foreground hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground md:h-8 md:w-8",
            className
          )}
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.edit(product, triggerRef)}>
          <Pencil aria-hidden="true" className="text-muted-foreground" />
          {t("edit")}
        </DropdownMenuItem>
        <DropdownMenuItem className={MENU_ITEM} onSelect={() => actions.copy(product, triggerRef)}>
          <Copy aria-hidden="true" className="text-muted-foreground" />
          {t("copy")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className={cn(MENU_ITEM, DESTRUCTIVE)} onSelect={() => actions.remove(product)}>
          <Trash2 aria-hidden="true" />
          {t("remove")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Tablet and desktop. */
function ProductTable({ rows, actions }: { rows: Product[]; actions: RowActions | null }) {
  const t = useTranslations("Products");
  const priceOf = useProductPrice();
  return (
    <div className="hidden overflow-hidden rounded-xl border bg-card shadow-card md:block">
      <Table>
        <TableCaption className="sr-only">{t("title")}</TableCaption>
        <TableHeader>
          <TableRow className="bg-muted/50 hover:bg-muted/50">
            <TableHead className="h-11 pl-5 text-xs font-medium">{t("fields.name")}</TableHead>
            <TableHead className="h-11 pl-6 text-xs font-medium">{t("fields.unit")}</TableHead>
            <TableHead className={cn("h-11 pl-6 text-right text-xs font-medium", !actions && "pr-5")}>
              {t("fields.unitPrice")}
            </TableHead>
            {actions ? (
              <TableHead className="h-11 w-14 pr-3">
                <span className="sr-only">{t("actions")}</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((product) => (
            <TableRow
              key={product.id}
              className={cn(
                "group relative",
                actions ? "hover:bg-muted/40 has-[button:focus-visible]:bg-muted/60" : "hover:bg-transparent"
              )}
            >
              {/* w-full + max-w-0: this column takes the space the others leave and truncates. */}
              <TableCell className="w-full max-w-0 py-3 pl-5">
                <ProductName product={product} actions={actions} />
              </TableCell>
              <TableCell className="whitespace-nowrap py-3 pl-6 text-muted-foreground">{product.unit ?? ""}</TableCell>
              <TableCell className={cn("money py-3 pl-6 text-right text-foreground", !actions && "pr-5")}>
                <span className="font-medium">{priceOf(product) ?? "—"}</span>
                {product.isTaxable ? null : (
                  <span className="block text-xs text-muted-foreground">{t("untaxed")}</span>
                )}
              </TableCell>
              {actions ? (
                <TableCell className="py-2 pr-3 text-right">
                  <ProductMenu product={product} actions={actions} />
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Phones. */
function ProductRows({ rows, actions }: { rows: Product[]; actions: RowActions | null }) {
  const t = useTranslations("Products");
  const priceOf = useProductPrice();
  return (
    <ul className="divide-y rounded-xl border bg-card shadow-card md:hidden">
      {rows.map((product) => (
        <li
          key={product.id}
          className="group relative flex items-center gap-3 py-2 pl-4 pr-1.5 last:rounded-b-xl first:rounded-t-xl has-[button:focus-visible]:bg-muted/60"
        >
          <div className="min-w-0 flex-1 py-1">
            <ProductName product={product} actions={actions} />
          </div>
          <div className={cn("shrink-0 py-1 text-right", !actions && "pr-2.5")}>
            <p className="money font-medium">{priceOf(product) ?? "—"}</p>
            {product.unit || !product.isTaxable ? (
              <p className="text-xs text-muted-foreground">
                {[product.unit, product.isTaxable ? null : t("untaxed")].filter(Boolean).join(" · ")}
              </p>
            ) : null}
          </div>
          {actions ? <ProductMenu product={product} actions={actions} className="shrink-0" /> : null}
        </li>
      ))}
    </ul>
  );
}

/** The price list page: everyone reads it, administrators keep it. */
export function PriceList({ data, metadata, q }: PriceListPage & { q: string }) {
  const t = useTranslations("Products");
  const tCommon = useTranslations("Common");
  const locale = useLocale();
  const router = useRouter();
  const { isAdmin } = useViewer();
  const [form, setForm] = useState<{ product: ProductDraft; returnFocusRef?: FocusRef } | null>(null);
  const [importing, setImporting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const empty = metadata.total === 0 && !q;
  const exportHref = `/api/export/products?lang=${encodeURIComponent(locale)}`;

  const refresh = () => router.refresh();
  // An action that throws means the proxy's 401, unless there is no network at all.
  const sessionExpired = () => {
    if (browserIsOffline()) toast.error(t("failed"));
    else reloadForSignIn(tCommon("sessionExpired"));
  };

  /** Runs an action and says so when it failed. */
  const attempt = async (action: () => Promise<ActionResult>): Promise<boolean> => {
    try {
      const result = await action();
      if (result.success || result.code === "NOT_FOUND") return true;
      if (result.code === "UNAUTHORIZED") sessionExpired();
      else toast.error(t(result.code === "FORBIDDEN" ? "adminsOnly" : "failed"));
    } catch (error) {
      console.error(error);
      sessionExpired();
    }
    return false;
  };

  const restore = async ({ name, description, unit, unitPrice, currency, isTaxable }: Product) => {
    const input = {
      name,
      description: description ?? "",
      unit: unit ?? "",
      unitPrice: unitPrice === null ? null : fromCents(unitPrice),
      currency,
      isTaxable,
    };
    if (await attempt(() => saveProduct(input))) refresh();
  };

  const remove = async (product: Product) => {
    if (!(await attempt(() => removeProduct(product.id)))) return;
    // The row that had the focus is about to go.
    document.getElementById("main")?.focus();
    refresh();
    toast(t("removed", { name: product.name }), {
      action: { label: t("undo"), onClick: () => void restore(product) },
      duration: ACTION_TOAST_DURATION_MS,
    });
  };

  const actions: RowActions | null = isAdmin
    ? {
        edit: (product, returnFocusRef) => setForm({ product, returnFocusRef }),
        copy: (product, returnFocusRef) => setForm({ product: { ...product, id: undefined }, returnFocusRef }),
        remove: (product) => void remove(product),
      }
    : null;

  return (
    <>
      <PageHeader
        title={t("title")}
        description={
          empty ? null : q ? t("results", { count: metadata.total }) : t("count", { count: metadata.total })
        }
        actions={
          empty ? null : isAdmin ? (
            <>
              <Button
                variant="outline"
                className="h-10 rounded-lg bg-card shadow-card sm:h-9"
                onClick={() => setImporting(true)}
              >
                {t("importAction")}
              </Button>
              <Button className="h-10 rounded-lg shadow-card sm:h-9" onClick={() => setForm({ product: {} })}>
                {t("addTitle")}
              </Button>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button
                    ref={moreRef}
                    variant="ghost"
                    size="icon"
                    aria-label={t("more")}
                    className="size-10 text-muted-foreground hover:text-foreground sm:size-9"
                  >
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuItem asChild className={MENU_ITEM}>
                    <DownloadLink href={exportHref}>
                      <Download aria-hidden="true" className="text-muted-foreground" />
                      {t("exportCsv")}
                    </DownloadLink>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className={cn(MENU_ITEM, DESTRUCTIVE)} onSelect={() => setClearing(true)}>
                    <Trash2 aria-hidden="true" />
                    {t("clear.action")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : (
            <Button asChild variant="outline" className="h-10 rounded-lg bg-card shadow-card sm:h-9">
              <DownloadLink href={exportHref}>{t("exportCsv")}</DownloadLink>
            </Button>
          )
        }
      />

      {empty ? (
        <EmptyState
          title={t("empty.title")}
          description={t(isAdmin ? "empty.description" : "empty.member")}
          action={
            isAdmin ? (
              <>
                <Button size="lg" className="h-11 rounded-lg" onClick={() => setImporting(true)}>
                  {t("empty.import")}
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  className="h-11 rounded-lg bg-card"
                  onClick={() => setForm({ product: {} })}
                >
                  {t("addTitle")}
                </Button>
              </>
            ) : null
          }
        />
      ) : (
        <ListQueryProvider>
          <ListSearchInput
            initialValue={q}
            label={t("search.label")}
            placeholder={t("search.placeholder")}
            className="max-w-xl"
          />
          <ListResults className="space-y-4">
            {data.length === 0 ? (
              <EmptyState
                title={t("noResults.title")}
                action={
                  <Button asChild variant="outline" className="h-11 rounded-lg sm:h-9">
                    <Link href="/products">{t("noResults.clear")}</Link>
                  </Button>
                }
              />
            ) : (
              <>
                <ProductTable rows={data} actions={actions} />
                <ProductRows rows={data} actions={actions} />
                <PaginationControls
                  currentPage={metadata.page}
                  totalPages={metadata.totalPages}
                  baseUrl="/products"
                  query={{ q: q || null }}
                  total={metadata.total}
                  pageSize={metadata.pageSize}
                />
              </>
            )}
          </ListResults>
        </ListQueryProvider>
      )}

      {form ? (
        <ProductDialog
          product={form.product}
          returnFocusRef={form.returnFocusRef}
          onSaved={refresh}
          onClose={() => setForm(null)}
          onSessionExpired={sessionExpired}
        />
      ) : null}
      {importing ? (
        <ImportDialog onImported={refresh} onClose={() => setImporting(false)} onSessionExpired={sessionExpired} />
      ) : null}
      <ClearListDialog
        open={clearing}
        onOpenChange={setClearing}
        attempt={attempt}
        onCleared={refresh}
        returnFocusRef={moreRef}
      />
    </>
  );
}
