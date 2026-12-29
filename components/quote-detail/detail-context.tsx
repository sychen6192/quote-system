"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { copyText } from "@/components/app-shell/copy-text";
import { downloadFile } from "@/components/app-shell/download";
import { useSession } from "@/components/app-shell/session";
import { DeleteQuoteDialog } from "@/components/delete-quote-button";
import { useOfferMarkSent, useSaveQuoteStatus } from "@/components/quotes/use-quote-status";
import { ACTION_TOAST_DURATION_MS } from "@/components/ui/toast-layer";
import type { AppLocale } from "@/i18n/locales";
import type { SharingBlock } from "@/lib/server/customer-link";
import { displayStatus as toDisplayStatus, type DisplayStatus, type QuoteStatus } from "@/lib/status";
import { useRouter } from "@/navigation";
import { LinkDialog } from "./link-dialog";
import { SendEmailDialog } from "./send-email-dialog";

/** The quote's customer page, as the link dialog shows it. */
export type SharingInfo = {
  /** why there can be no links */
  block: SharingBlock | null;
  /** null until somebody makes the link */
  url: string | null;
  views: number;
  /** formatted time */
  lastViewed: string | null;
  /** only the local network can open it, as far as the address tells */
  privateAddress: boolean;
};

export type QuoteDetailInfo = {
  id: number;
  quotationNumber: string;
  title: string | null;
  status: QuoteStatus;
  /** the customer accepted it online */
  signed: boolean;
  /** YYYY-MM-DD */
  validUntil: string;
  /** YYYY-MM-DD in the business timezone */
  today: string;
  customerName: string | null;
  customerEmail: string | null;
  /** the sender, for the share text */
  companyName: string;
  mailEnabled: boolean;
  /** people sign in: only they can open this page's own address */
  authEnabled: boolean;
  sharing: SharingInfo;
  locale: AppLocale;
  /** localized PDF file name, e.g. 報價單-QT-20261009-001.pdf */
  pdfFilename: string;
};

type QuoteDetailContextValue = {
  quote: QuoteDetailInfo;
  /** optimistic while a change is in flight */
  status: QuoteStatus;
  displayStatus: DisplayStatus;
  statusPending: boolean;
  /** `returnFocus`: where the focus goes if this has to ask first. */
  changeStatus: (next: QuoteStatus, returnFocus?: RefObject<HTMLElement | null>) => void;
  /** /api/quotes/<id>/pdf?download=1&lang=… */
  downloadHref: string;
  /** The PDF was downloaded: a draft offers to be marked as sent. */
  pdfDownloaded: () => void;
  openSendDialog: () => void;
  openLinkDialog: () => void;
  openDeleteDialog: (returnFocus?: RefObject<HTMLElement | null>) => void;
  /** Starts fetching the PDF so a later share() can hand it over within the tap. */
  prepareShare: () => void;
  share: () => Promise<void>;
  print: () => void;
};

const QuoteDetailContext = createContext<QuoteDetailContextValue | null>(null);

export function useQuoteDetail(): QuoteDetailContextValue {
  const value = useContext(QuoteDetailContext);
  if (!value) throw new Error("useQuoteDetail must be used within <QuoteDetailProvider>");
  return value;
}

function canShareFiles(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    typeof File === "function"
  );
}

/** Shows a "Preparing the PDF…" toast only if the file takes a moment. */
async function withSlowToast<T>(work: Promise<T>, message: string): Promise<T> {
  let toastId: string | number | undefined;
  const timer = window.setTimeout(() => {
    toastId = toast.loading(message);
  }, 400);
  try {
    return await work;
  } finally {
    window.clearTimeout(timer);
    if (toastId !== undefined) toast.dismiss(toastId);
  }
}

const SESSION_EXPIRED = "SessionExpired";

function errorName(error: unknown): string {
  return error instanceof Error || error instanceof DOMException ? error.name : "";
}

export function QuoteDetailProvider({ quote, children }: { quote: QuoteDetailInfo; children: ReactNode }) {
  const t = useTranslations("QuoteActions");
  const tCommon = useTranslations("Common");
  const { sessionExpired } = useSession();
  const router = useRouter();
  const statusReturnFocus = useRef<HTMLElement | null>(null);
  const { saveStatus, signedDialog } = useSaveQuoteStatus(
    useCallback(() => router.push("/quotes"), [router]),
    statusReturnFocus
  );
  const offerMarkSent = useOfferMarkSent();

  const [status, setOptimisticStatus] = useOptimistic(quote.status);
  const [statusPending, startStatusTransition] = useTransition();
  const [sendOpen, setSendOpen] = useState(false);
  // Remounts the dialog on every open: a fresh form with the current customer email.
  const [sendKey, setSendKey] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteReturnFocus = useRef<HTMLElement | null>(null);
  const pdfFile = useRef<Promise<File> | null>(null);

  // The toast's Undo runs after a re-render: it must call the latest version.
  const changeStatusRef = useRef<(next: QuoteStatus, undoable?: boolean) => void>(() => {});
  const changeStatus = useCallback(
    (next: QuoteStatus, undoable = true) => {
      const previous = status;
      if (next === previous) return;
      startStatusTransition(async () => {
        // Not shown before the user confirms that the signature goes.
        if (!quote.signed) setOptimisticStatus(next);
        await saveStatus(quote.id, previous, next, {
          undo: undoable ? () => changeStatusRef.current(previous, false) : undefined,
        });
      });
    },
    [quote.id, quote.signed, saveStatus, setOptimisticStatus, status]
  );
  // Read when a download or share finishes, after the click's render.
  const statusRef = useRef(status);
  useEffect(() => {
    changeStatusRef.current = changeStatus;
    statusRef.current = status;
  }, [changeStatus, status]);
  const pdfSent = useCallback(() => {
    if (statusRef.current !== "draft") return;
    offerMarkSent(quote.id, quote.quotationNumber, () => changeStatusRef.current("sent"));
  }, [offerMarkSent, quote.id, quote.quotationNumber]);

  const pdfUrl = `/api/quotes/${quote.id}/pdf?lang=${encodeURIComponent(quote.locale)}`;

  const loadPdfFile = useCallback(() => {
    pdfFile.current ??= (async () => {
      const saved: { file?: File } = {};
      const outcome = await downloadFile(pdfUrl, {
        fetch: (input, init) => window.fetch(input, init),
        save: (blob) => {
          saved.file = new File([blob], quote.pdfFilename, { type: "application/pdf" });
        },
      });
      if (outcome === "unauthorized") {
        const error = new Error("The session has expired");
        error.name = SESSION_EXPIRED;
        throw error;
      }
      if (!saved.file) throw new Error("PDF request failed");
      return saved.file;
    })().catch((error: unknown) => {
      pdfFile.current = null;
      throw error;
    });
    return pdfFile.current;
  }, [pdfUrl, quote.pdfFilename]);

  // Always a new one: the quote may have been edited since, also in another tab.
  const prepareShare = useCallback(() => {
    pdfFile.current = null;
    if (canShareFiles()) loadPdfFile().catch(() => {});
  }, [loadPdfFile]);

  // Where files cannot be shared: the customer's link, else this page's address for colleagues.
  const shareLink = useCallback(async () => {
    if (!quote.sharing.block) {
      setLinkOpen(true);
      return;
    }
    const url = window.location.href.split("#")[0];
    if (await copyText(url)) {
      toast.success(t("shareSheet.copied"), {
        description: t(quote.authEnabled ? "shareSheet.copiedHint" : "shareSheet.copiedHintOpen"),
      });
    } else {
      // Nothing on this page to select: show the link so it can be copied by hand.
      toast.error(tCommon("copyFailed"), { description: url, duration: 10_000 });
    }
  }, [quote.authEnabled, quote.sharing.block, t, tCommon]);

  const share = useCallback(
    async function shareQuote(): Promise<void> {
      if (canShareFiles()) {
        let file: File | null = null;
        try {
          file = await withSlowToast(loadPdfFile(), t("shareSheet.preparing"));
        } catch (error) {
          if (errorName(error) === SESSION_EXPIRED) {
            sessionExpired();
            return;
          }
          console.error(error);
        }
        if (file && navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({
              files: [file],
              title: t("shareSheet.title", { number: quote.quotationNumber }),
              text: t("shareSheet.text", { number: quote.quotationNumber, company: quote.companyName }),
            });
            pdfSent();
            return;
          } catch (error) {
            const name = errorName(error);
            if (name === "AbortError") return;
            // Waiting for the PDF used up the tap's user activation (Safari):
            // the file is ready now, so a second tap shares straight away.
            if (name === "NotAllowedError") {
              toast(t("shareSheet.title", { number: quote.quotationNumber }), {
                action: { label: t("share"), onClick: () => void shareQuote() },
                duration: ACTION_TOAST_DURATION_MS,
              });
              return;
            }
            console.error(error);
          }
        }
      }
      await shareLink();
    },
    [shareLink, loadPdfFile, pdfSent, quote.companyName, quote.quotationNumber, sessionExpired, t]
  );

  const value = useMemo<QuoteDetailContextValue>(
    () => ({
      quote,
      status,
      displayStatus: toDisplayStatus(status, quote.validUntil, quote.today),
      statusPending,
      changeStatus: (next, returnFocus) => {
        statusReturnFocus.current = returnFocus?.current ?? null;
        changeStatus(next);
      },
      downloadHref: `${pdfUrl}&download=1`,
      pdfDownloaded: pdfSent,
      openSendDialog: () => {
        setSendKey((key) => key + 1);
        setSendOpen(true);
      },
      openLinkDialog: () => setLinkOpen(true),
      openDeleteDialog: (returnFocus) => {
        deleteReturnFocus.current = returnFocus?.current ?? null;
        setDeleteOpen(true);
      },
      prepareShare,
      share,
      print: () => window.print(),
    }),
    [changeStatus, pdfSent, pdfUrl, prepareShare, quote, share, status, statusPending]
  );

  return (
    <QuoteDetailContext.Provider value={value}>
      {children}
      <SendEmailDialog key={sendKey} open={sendOpen} onOpenChange={setSendOpen} />
      <LinkDialog open={linkOpen} onOpenChange={setLinkOpen} />
      {signedDialog}
      <DeleteQuoteDialog
        id={quote.id}
        quotationNumber={quote.quotationNumber}
        accepted={status === "accepted"}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        redirectTo="/quotes"
        returnFocusRef={deleteReturnFocus}
      />
    </QuoteDetailContext.Provider>
  );
}
