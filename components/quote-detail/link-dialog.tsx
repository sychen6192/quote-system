"use client";

import { useId, useState } from "react";
import { AlertTriangle, Copy, ExternalLink, Loader2, Share2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { createQuoteLink, deleteQuoteLink } from "@/actions/quote-link";
import { copyWithToast } from "@/components/app-shell/copy-text";
import { reloadForSignIn } from "@/components/app-shell/session";
import { useViewer } from "@/components/providers/viewer-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Link } from "@/navigation";
import { useQuoteDetail } from "./detail-context";

/** The address of the page where the customer reads and answers this quote. */
export function LinkDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("QuoteActions.link");
  const { quote } = useQuoteDetail();
  const [confirming, setConfirming] = useState(false);
  const url = quote.sharing.url;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setConfirming(false);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg" closeLabel={t("close")}>
        <DialogHeader className="space-y-1.5 pr-6 text-left">
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        {quote.sharing.block ? (
          <Blocked reason={quote.sharing.block} />
        ) : confirming ? (
          <ConfirmRemoval onDone={() => setConfirming(false)} />
        ) : url ? (
          <Address url={url} onRemove={() => setConfirming(true)} />
        ) : (
          <Create />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Blocked({ reason }: { reason: "signInOff" | "noSecret" }) {
  const t = useTranslations("QuoteActions.link");
  const { isAdmin } = useViewer();
  return (
    <div className="space-y-1 rounded-lg border border-warning/30 bg-warning/10 p-3.5 text-sm">
      <p>{t(`blocked.${reason}`)}</p>
      {reason === "signInOff" && isAdmin ? (
        <Link
          href="/settings#users"
          className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline sm:min-h-8"
        >
          {t("blocked.users")}
        </Link>
      ) : null}
    </div>
  );
}

/** Runs one of the link actions; the page behind the dialog refreshes with its result. */
function useLinkAction() {
  const t = useTranslations("QuoteActions.link");
  const tCommon = useTranslations("Common");
  const [pending, setPending] = useState(false);
  const run = async (action: () => Promise<{ success: true } | { success: false; code: string }>) => {
    if (pending) return false;
    setPending(true);
    try {
      const result = await action();
      if (result.success) return true;
      if (result.code === "UNAUTHORIZED") reloadForSignIn(tCommon("sessionExpired"));
      else toast.error(t(result.code === "NOT_FOUND" ? "notFound" : "failed"));
      return false;
    } catch (error) {
      console.error(error);
      toast.error(t("failed"));
      return false;
    } finally {
      setPending(false);
    }
  };
  return { pending, run };
}

function Create() {
  const t = useTranslations("QuoteActions.link");
  const { quote, status } = useQuoteDetail();
  const { pending, run } = useLinkAction();
  return (
    <DialogFooter className="items-center gap-3 sm:justify-between">
      <p className="text-sm text-muted-foreground">{status === "draft" ? t("marksSent") : null}</p>
      <Button
        onClick={() => void run(() => createQuoteLink(quote.id, quote.locale))}
        disabled={pending}
        className="h-11 w-full sm:h-10 sm:w-auto"
      >
        {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
        {t("create")}
      </Button>
    </DialogFooter>
  );
}

function Address({ url, onRemove }: { url: string; onRemove: () => void }) {
  const t = useTranslations("QuoteActions.link");
  const tCommon = useTranslations("Common");
  const { quote } = useQuoteDetail();
  const { isAdmin } = useViewer();
  const id = useId();
  const { views, lastViewed, privateAddress } = quote.sharing;
  // Rendered in the browser only: the dialog opens on a click.
  const canShare = typeof navigator.share === "function";

  const copy = () => copyWithToast(url, t("copied"), tCommon("copyFailed"));
  const share = async () => {
    try {
      await navigator.share({
        title: t("shareTitle", { number: quote.quotationNumber }),
        text: t("shareText", { number: quote.quotationNumber, company: quote.companyName }),
        url,
      });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) await copy();
    }
  };

  return (
    <>
      <div className="space-y-2">
        <Label htmlFor={id}>{t("address")}</Label>
        <div className="flex gap-2">
          <Input
            id={id}
            readOnly
            value={url}
            onFocus={(event) => event.target.select()}
            className="h-11 min-w-0 flex-1 font-mono text-sm md:h-10"
          />
          <Button
            variant={canShare ? "outline" : "default"}
            onClick={() => void copy()}
            className="h-11 shrink-0 md:h-10"
          >
            <Copy aria-hidden="true" />
            {t("copy")}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          {views > 0 && lastViewed ? t("viewed", { count: views, time: lastViewed }) : t("notViewed")}
        </p>
      </div>

      {privateAddress ? (
        <div className="flex gap-3 rounded-lg border border-warning/30 bg-warning/10 p-3.5 text-sm">
          <AlertTriangle aria-hidden="true" className="mt-px size-5 shrink-0 text-warning" />
          <div>
            <p>{t("privateAddress")}</p>
            {isAdmin ? (
              <Link
                href="/settings#quotes"
                className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline sm:min-h-8"
              >
                {t("setPublicUrl")}
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}

      <DialogFooter className="gap-2 sm:justify-between">
        <Button
          variant="ghost"
          onClick={onRemove}
          className="h-11 text-destructive hover:bg-destructive/10 hover:text-destructive sm:-ml-3 md:h-10"
        >
          {t("remove")}
        </Button>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button asChild variant="outline" className="h-11 md:h-10">
            <a href={url} target="_blank" rel="noopener">
              <ExternalLink aria-hidden="true" />
              {t("open")}
            </a>
          </Button>
          {canShare ? (
            <Button onClick={() => void share()} className="h-11 md:h-10">
              <Share2 aria-hidden="true" />
              {t("share")}
            </Button>
          ) : null}
        </div>
      </DialogFooter>
    </>
  );
}

function ConfirmRemoval({ onDone }: { onDone: () => void }) {
  const t = useTranslations("QuoteActions.link");
  const { quote } = useQuoteDetail();
  const { pending, run } = useLinkAction();
  return (
    <>
      <p role="alert" className="text-sm">
        {t("removeWarning")}
      </p>
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onDone} disabled={pending} className="h-11 md:h-10">
          {t("cancel")}
        </Button>
        <Button
          variant="destructive"
          disabled={pending}
          onClick={async () => {
            if (!(await run(() => deleteQuoteLink(quote.id)))) return;
            toast.success(t("removed"));
            onDone();
          }}
          className="h-11 md:h-10"
        >
          {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {t("remove")}
        </Button>
      </DialogFooter>
    </>
  );
}
