"use client";

import { useRef, useState, type ReactNode, type RefObject } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Link2,
  MoreHorizontal,
  Pencil,
  Printer,
  Send,
  Share2,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { DownloadLink } from "@/components/app-shell/download-link";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHandle, SheetTitle } from "@/components/ui/sheet";
import { StatusDot } from "@/components/quotes/quote-status-badge";
import { StatusMenuItems } from "@/components/quotes/status-menu-items";
import { QUOTE_STATUS_VALUES } from "@/lib/status";
import { cn } from "@/lib/utils";
import { Link } from "@/navigation";
import { useQuoteDetail } from "./detail-context";

const editHref = (id: number) => `/quotes/${id}/edit`;
const duplicateHref = (id: number) => ({ pathname: "/quotes/new", query: { from: String(id) } });

/**
 * Desktop / tablet toolbar. The filled button is the next step: the PDF to
 * pass on, and once the quote is with the customer, recording that they
 * accepted. Then Send, status, edit and the rest.
 */
export function QuoteToolbar({ className }: { className?: string }) {
  const t = useTranslations("QuoteActions");
  const { quote, displayStatus, downloadHref, pdfDownloaded, openSendDialog, openLinkDialog, changeStatus } =
    useQuoteDetail();
  const awaitingAnswer = displayStatus === "sent";

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {awaitingAnswer ? (
        <Button onClick={() => changeStatus("accepted")}>
          <Check aria-hidden="true" />
          {t("status.markAccepted")}
        </Button>
      ) : null}
      <Button asChild variant={awaitingAnswer ? "outline" : "default"}>
        {/* A link, not a new window: popup blockers and standalone PWAs swallow those. */}
        <DownloadLink href={downloadHref} onSaved={pdfDownloaded}>
          <Download aria-hidden="true" />
          {t("downloadPdf")}
        </DownloadLink>
      </Button>
      <Button variant="outline" onClick={openSendDialog}>
        <Send aria-hidden="true" />
        {t("sendEmail")}
      </Button>
      <Button variant="outline" onClick={openLinkDialog}>
        <Link2 aria-hidden="true" />
        {t("customerLink")}
      </Button>
      <StatusMenu />
      <Button asChild variant="outline">
        <Link href={editHref(quote.id)}>
          <Pencil aria-hidden="true" />
          {t("edit")}
        </Link>
      </Button>
      <MoreMenu />
    </div>
  );
}

function StatusMenu() {
  const t = useTranslations("QuoteActions");
  const tStatus = useTranslations("Status");
  const { status, statusPending, changeStatus } = useQuoteDetail();
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={triggerRef} variant="outline" aria-busy={statusPending || undefined}>
          <StatusDot status={status} />
          <span className="sr-only">{t("status.change")}: </span>
          {tStatus(status)}
          <ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{t("status.change")}</DropdownMenuLabel>
        <StatusMenuItems
          value={status}
          onChange={(next) => changeStatus(next, triggerRef)}
          itemClassName="py-2"
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MoreMenu() {
  const t = useTranslations("QuoteActions");
  const { quote, prepareShare, share, print, openDeleteDialog } = useQuoteDetail();
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <DropdownMenu onOpenChange={(open) => open && prepareShare()}>
      <DropdownMenuTrigger asChild>
        <Button ref={triggerRef} variant="outline" size="icon" aria-label={t("more")} title={t("more")}>
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem asChild className="gap-2 py-2">
          <Link href={duplicateHref(quote.id)}>
            <Copy aria-hidden="true" />
            {t("duplicate")}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem className="gap-2 py-2" onSelect={() => void share()}>
          <Share2 aria-hidden="true" />
          {t("share")}
        </DropdownMenuItem>
        <DropdownMenuItem className="gap-2 py-2" onSelect={print}>
          <Printer aria-hidden="true" />
          {t("print")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="gap-2 py-2 text-destructive focus:bg-destructive/10 focus:text-destructive"
          onSelect={() => openDeleteDialog(triggerRef)}
        >
          <Trash2 aria-hidden="true" />
          {t("delete")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Phones: a fixed bar with the two main actions and a sheet with the rest.
 * Once the quote is with the customer, "Mark accepted" takes the place of
 * Send, which moves into the sheet.
 */
export function MobileActionBar() {
  const t = useTranslations("QuoteActions");
  const { displayStatus, downloadHref, pdfDownloaded, openSendDialog, prepareShare, changeStatus } =
    useQuoteDetail();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const awaitingAnswer = displayStatus === "sent";

  return (
    <>
      <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 px-4 pb-safe-3 pt-3 shadow-[0_-4px_16px_-8px_hsl(var(--shadow-color)/0.15)] backdrop-blur-md supports-[backdrop-filter]:bg-background/80 md:hidden print:hidden">
        <div className="mx-auto flex max-w-lg items-center gap-2 pl-safe pr-safe">
          {awaitingAnswer ? (
            <Button className="h-12 flex-1 text-[15px]" onClick={() => changeStatus("accepted")}>
              {t("status.markAcceptedShort")}
            </Button>
          ) : null}
          <Button asChild variant={awaitingAnswer ? "outline" : "default"} className="h-12 flex-1 text-[15px]">
            <DownloadLink href={downloadHref} onSaved={pdfDownloaded}>
              <Download aria-hidden="true" />
              {t("downloadPdf")}
            </DownloadLink>
          </Button>
          {awaitingAnswer ? null : (
            <Button variant="outline" className="h-12 flex-1 text-[15px]" onClick={openSendDialog}>
              <Send aria-hidden="true" />
              {t("send")}
            </Button>
          )}
          <Button
            ref={moreRef}
            variant="outline"
            className="size-12 shrink-0 p-0"
            aria-label={t("more")}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            onClick={() => {
              prepareShare();
              setMoreOpen(true);
            }}
          >
            <MoreHorizontal aria-hidden="true" className="!size-5" />
          </Button>
        </div>
      </div>
      <MoreSheet open={moreOpen} onOpenChange={setMoreOpen} returnFocusRef={moreRef} />
    </>
  );
}

function SheetAction({
  icon,
  children,
  onClick,
  tone,
}: {
  icon: ReactNode;
  children: ReactNode;
  onClick?: () => void;
  tone?: "destructive";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-[15px] font-medium transition-colors hover:bg-muted active:bg-muted [&_svg]:size-5 [&_svg]:shrink-0",
        tone === "destructive" ? "text-destructive hover:bg-destructive/10" : "text-foreground [&_svg]:text-muted-foreground"
      )}
    >
      {icon}
      {children}
    </button>
  );
}

function MoreSheet({
  open,
  onOpenChange,
  returnFocusRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
}) {
  const t = useTranslations("QuoteActions");
  const tStatus = useTranslations("Status");
  const {
    quote,
    status,
    displayStatus,
    changeStatus,
    openSendDialog,
    openLinkDialog,
    share,
    print,
    openDeleteDialog,
  } = useQuoteDetail();

  // Close first, then act: the print dialog / share sheet / confirmation
  // should not open on top of this sheet.
  const run = (action: () => void) => () => {
    onOpenChange(false);
    window.setTimeout(action, 150);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="gap-0 px-3 pt-3 pb-safe-4" closeLabel={t("more")}>
        <SheetHandle className="mb-3 mt-0" />
        <div className="px-3 pb-2">
          <SheetTitle className="text-base">{t("moreTitle", { number: quote.quotationNumber })}</SheetTitle>
          <SheetDescription className="sr-only">{t("more")}</SheetDescription>
        </div>

        <nav className="space-y-0.5">
          {/* The bar shows "Mark accepted" instead of Send for a sent quote. */}
          {displayStatus === "sent" ? (
            <SheetAction icon={<Send aria-hidden="true" />} onClick={run(openSendDialog)}>
              {t("sendEmail")}
            </SheetAction>
          ) : null}
          <SheetAction icon={<Link2 aria-hidden="true" />} onClick={run(openLinkDialog)}>
            {t("customerLink")}
          </SheetAction>
          <Link
            href={editHref(quote.id)}
            onClick={() => onOpenChange(false)}
            className="flex min-h-12 items-center gap-3 rounded-lg px-3 text-[15px] font-medium hover:bg-muted [&_svg]:size-5 [&_svg]:text-muted-foreground"
          >
            <Pencil aria-hidden="true" />
            {t("edit")}
          </Link>
          <Link
            href={duplicateHref(quote.id)}
            onClick={() => onOpenChange(false)}
            className="flex min-h-12 items-center gap-3 rounded-lg px-3 text-[15px] font-medium hover:bg-muted [&_svg]:size-5 [&_svg]:text-muted-foreground"
          >
            <Copy aria-hidden="true" />
            {t("duplicate")}
          </Link>
          <SheetAction icon={<Share2 aria-hidden="true" />} onClick={() => {
            onOpenChange(false);
            // Called within the tap so the share sheet keeps its user activation.
            void share();
          }}>
            {t("share")}
          </SheetAction>
          <SheetAction icon={<Printer aria-hidden="true" />} onClick={run(print)}>
            {t("print")}
          </SheetAction>
        </nav>

        <div className="mx-3 my-3 border-t" />
        <fieldset className="px-3">
          <legend className="pb-2 text-xs font-medium text-muted-foreground">{t("status.change")}</legend>
          <div className="grid grid-cols-2 gap-2">
            {QUOTE_STATUS_VALUES.map((value) => {
              const current = value === status;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={current}
                  onClick={() => {
                    if (!current) changeStatus(value, returnFocusRef);
                    onOpenChange(false);
                  }}
                  className={cn(
                    "flex min-h-12 items-center gap-2.5 rounded-lg border px-3 text-left text-sm font-medium transition-colors",
                    current ? "border-primary bg-primary/5 text-foreground" : "hover:bg-muted"
                  )}
                >
                  <StatusDot status={value} />
                  <span className="flex-1">{tStatus(value)}</span>
                  {current ? <Check aria-hidden="true" className="size-4 text-primary" /> : null}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="mx-3 my-3 border-t" />
        <SheetAction
          tone="destructive"
          icon={<Trash2 aria-hidden="true" />}
          onClick={run(() => openDeleteDialog(returnFocusRef))}
        >
          {t("delete")}
        </SheetAction>
      </SheetContent>
    </Sheet>
  );
}
