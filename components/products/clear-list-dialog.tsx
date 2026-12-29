"use client";

import { useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { clearPriceList } from "@/actions/products";
import type { ActionResult } from "@/actions/types";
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

/** Asks before every product is removed, for a list that is to be imported anew. */
export function ClearListDialog({
  open,
  onOpenChange,
  attempt,
  onCleared,
  returnFocusRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  attempt: (action: () => Promise<ActionResult>) => Promise<boolean>;
  onCleared: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("Products.clear");
  const tCommon = useTranslations("Common");
  const [pending, setPending] = useState(false);

  const confirm = async () => {
    setPending(true);
    const done = await attempt(clearPriceList);
    setPending(false);
    if (!done) return;
    onOpenChange(false);
    toast.success(t("done"));
    onCleared();
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <AlertDialogContent
        className="rounded-xl sm:max-w-md"
        onCloseAutoFocus={(event) => {
          // The menu it was opened from goes together with the last product.
          event.preventDefault();
          (returnFocusRef.current ?? document.getElementById("main"))?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t("title")}</AlertDialogTitle>
          <AlertDialogDescription>{t("description")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:gap-0">
          <AlertDialogCancel disabled={pending} className="h-11 sm:h-9">
            {tCommon("cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault();
              void confirm();
            }}
            disabled={pending}
            className="h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90 sm:h-9"
          >
            {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {t("confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
