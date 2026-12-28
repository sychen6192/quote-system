"use client";

import { useCallback, useState, type ReactNode, type RefObject } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { setQuoteStatus } from "@/actions/quote-status";
import { useSession } from "@/components/app-shell/session";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ACTION_TOAST_DURATION_MS } from "@/components/ui/toast-layer";
import type { QuoteStatus } from "@/lib/status";
import { useRouter } from "@/navigation";

type SaveOptions = {
  /** offered in the toast that reports the change */
  undo?: () => void;
  /** the user knows that what the customer accepted online no longer stands */
  voidSignature?: boolean;
};

/**
 * Saves a status change (quote page and quotes list) and reports it: a toast
 * with Undo when `undo` is given, or the error. Resolves to whether it saved.
 * `from` is the status on screen: nothing changes if it is no longer that.
 * Render `signedDialog`: it asks first when the customer accepted online, and
 * gives the focus back to `returnFocusRef` (the menu it comes from is gone).
 */
export function useSaveQuoteStatus(
  onNotFound: () => void,
  returnFocusRef?: RefObject<HTMLElement | null>
): {
  saveStatus: (id: number, from: QuoteStatus, next: QuoteStatus, options?: SaveOptions) => Promise<boolean>;
  signedDialog: ReactNode;
} {
  const t = useTranslations("QuoteActions");
  const tStatus = useTranslations("Status");
  const tCommon = useTranslations("Common");
  const { sessionExpired, actionThrew } = useSession();
  const router = useRouter();
  const [signed, setSigned] = useState<{ id: number; next: QuoteStatus; signer: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const saveStatus = useCallback(
    async (
      id: number,
      from: QuoteStatus,
      next: QuoteStatus,
      { undo, voidSignature = false }: SaveOptions = {}
    ): Promise<boolean> => {
      let result: Awaited<ReturnType<typeof setQuoteStatus>>;
      try {
        result = await setQuoteStatus(id, next, { from, voidSignature });
      } catch (error) {
        await actionThrew(error);
        return false;
      }
      if (result.success) {
        toast.success(t("status.changed", { status: tStatus(next) }), {
          id: `quote-status-${id}`,
          action: undo ? { label: t("status.undo"), onClick: undo } : undefined,
          duration: undo ? ACTION_TOAST_DURATION_MS : undefined,
        });
        return true;
      }
      if (result.code === "UNAUTHORIZED") {
        sessionExpired();
      } else if (result.code === "SIGNED") {
        setSigned({ id, next, signer: result.signer });
        setAsking(true);
      } else if (result.code === "NOT_FOUND") {
        toast.error(t("status.notFound"));
        onNotFound();
      } else if (result.code === "CONFLICT") {
        // The answer brought the page up to date.
        toast.error(t("status.changedMeanwhile"));
      } else {
        toast.error(t("status.failed"));
      }
      return false;
    },
    [actionThrew, onNotFound, sessionExpired, t, tStatus]
  );

  const confirm = async () => {
    if (!signed) return;
    setConfirming(true);
    await saveStatus(signed.id, "accepted", signed.next, { voidSignature: true });
    setConfirming(false);
    setAsking(false);
  };

  const signedDialog = (
    <AlertDialog
      open={asking}
      onOpenChange={(open) => {
        if (open || confirming) return;
        setAsking(false);
        // They may only learn from this dialog that the customer has accepted.
        router.refresh();
      }}
    >
      <AlertDialogContent
        className="rounded-xl sm:max-w-md"
        onCloseAutoFocus={(event) => {
          if (!returnFocusRef?.current?.isConnected) return;
          event.preventDefault();
          returnFocusRef.current.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="[overflow-wrap:anywhere]">
            {t("status.signed.title", { name: signed?.signer ?? "" })}
          </AlertDialogTitle>
          <AlertDialogDescription>{t("status.signed.description")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:gap-0">
          <AlertDialogCancel disabled={confirming} className="h-11 sm:h-9">
            {tCommon("cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault();
              void confirm();
            }}
            disabled={confirming}
            className="h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90 sm:h-9"
          >
            {confirming ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {t("status.change")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { saveStatus, signedDialog };
}

/**
 * After a draft's PDF went out (downloaded or shared), offers to mark the
 * quote as sent: sharing a PDF is how most quotes reach the customer, and
 * only emailing from the app marks them sent by itself.
 */
export function useOfferMarkSent() {
  const t = useTranslations("QuoteActions");

  return useCallback(
    (id: number, quotationNumber: string, markSent: () => void) => {
      toast(t("status.sentPrompt", { number: quotationNumber }), {
        id: `quote-sent-prompt-${id}`,
        action: { label: t("status.markSent"), onClick: markSent },
        duration: ACTION_TOAST_DURATION_MS,
      });
    },
    [t]
  );
}
