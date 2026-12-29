"use client";

import { createContext, useContext, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  MAX_ANSWER_COMMENT_LENGTH,
  MAX_SIGNER_NAME_LENGTH,
  type QuoteAnswerInput,
} from "@/lib/schemas/quote-answer";
import { isBlankSignature, type Stroke } from "@/lib/signature";
import { useRouter } from "@/navigation";
import { SignaturePad } from "./signature-pad";

export type AnswerableQuote = {
  token: string;
  /** what is on the page; sent back so that a later edit cannot be accepted unseen */
  version: string;
  number: string;
  /** formatted */
  total: string;
};

type Decision = QuoteAnswerInput["decision"];
type Outcome = "ok" | "changed" | "answered" | "expired" | "unavailable" | "rateLimited" | "invalid" | "failed";

const OUTCOMES: Record<string, Outcome> = {
  changed: "changed",
  answered: "answered",
  expired: "expired",
  gone: "unavailable",
  draft: "unavailable",
  RATE_LIMITED: "rateLimited",
  VALIDATION: "invalid",
};

/** The page itself is out of date: show it as it is now. */
const STALE: readonly Outcome[] = ["changed", "answered", "expired", "unavailable"];

async function sendAnswer(token: string, answer: QuoteAnswerInput): Promise<Outcome> {
  try {
    const response = await fetch(`/api/q/${token}/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(answer),
    });
    if (response.ok) return "ok";
    const body = (await response.json()) as { error?: string };
    return OUTCOMES[body.error ?? ""] ?? "failed";
  } catch {
    return "failed";
  }
}

const OpenContext = createContext<(decision: Decision) => void>(() => {});

/** Holds the two dialogs; AnswerButtons inside it open them. */
export function AnswerProvider({ quote, children }: { quote: AnswerableQuote; children: ReactNode }) {
  const [open, setOpen] = useState<Decision | null>(null);
  // A new form every time it opens.
  const [round, setRound] = useState(0);
  const show = (decision: Decision) => {
    setRound((current) => current + 1);
    setOpen(decision);
  };
  const close = () => setOpen(null);
  return (
    <OpenContext.Provider value={show}>
      {children}
      <AcceptDialog key={`accept-${round}`} quote={quote} open={open === "accepted"} onClose={close} />
      <DeclineDialog key={`decline-${round}`} quote={quote} open={open === "declined"} onClose={close} />
    </OpenContext.Provider>
  );
}

export function AnswerButtons({ className, buttonClassName }: { className?: string; buttonClassName?: string }) {
  const t = useTranslations("CustomerPage");
  const open = useContext(OpenContext);
  return (
    <div className={className}>
      <Button className={buttonClassName} onClick={() => open("accepted")}>
        {t("accept.open")}
      </Button>
      <Button variant="outline" className={buttonClassName} onClick={() => open("declined")}>
        {t("decline.open")}
      </Button>
    </div>
  );
}

function useAnswer(quote: AnswerableQuote, onClose: () => void) {
  const t = useTranslations("CustomerPage");
  const router = useRouter();
  const [pending, setPending] = useState(false);

  const send = async (answer: Omit<QuoteAnswerInput, "version">) => {
    if (pending) return;
    setPending(true);
    const outcome = await sendAnswer(quote.token, { ...answer, version: quote.version });
    setPending(false);
    if (outcome === "ok") {
      toast.success(t(`${answer.decision === "accepted" ? "accept" : "decline"}.done`));
    } else {
      toast.error(t(`errors.${outcome}`));
      if (!STALE.includes(outcome)) return;
    }
    onClose();
    router.refresh();
  };
  return { pending, send };
}

type DialogProps = { quote: AnswerableQuote; open: boolean; onClose: () => void };

function AcceptDialog({ quote, open, onClose }: DialogProps) {
  const t = useTranslations("CustomerPage");
  const tValidation = useTranslations("Validation");
  const id = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [missing, setMissing] = useState(false);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const { pending, send } = useAnswer(quote, onClose);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setMissing(true);
      nameRef.current?.focus();
      return;
    }
    void send({ decision: "accepted", name, signature: isBlankSignature({ strokes }) ? null : { strokes } });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} noValidate className="grid gap-5">
          <DialogHeader className="space-y-2 pr-6 text-left">
            <DialogTitle>{t("accept.title")}</DialogTitle>
            <DialogDescription>
              {t("accept.description", { number: quote.number, total: quote.total })}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor={`${id}-name`}>{t("accept.name")}</Label>
            <Input
              ref={nameRef}
              id={`${id}-name`}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setMissing(false);
              }}
              maxLength={MAX_SIGNER_NAME_LENGTH}
              autoComplete="name"
              disabled={pending}
              aria-required="true"
              aria-invalid={missing || undefined}
              aria-describedby={missing ? `${id}-name-error` : undefined}
              className="h-11"
            />
            <FieldError id={`${id}-name-error`}>{missing ? tValidation("required") : null}</FieldError>
          </div>

          <div className="space-y-2">
            <div className="flex min-h-6 items-center justify-between gap-3">
              <p id={`${id}-signature`} className="text-sm font-medium leading-none">
                {t("accept.signature")}{" "}
                <span className="font-normal text-muted-foreground">· {t("optional")}</span>
              </p>
              {strokes.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setStrokes([])}
                  disabled={pending}
                  className="relative rounded-md px-1.5 py-0.5 text-sm font-medium text-muted-foreground after:absolute after:-inset-x-1 after:-inset-y-2.5 after:content-[''] hover:text-foreground"
                >
                  {t("accept.clear")}
                </button>
              ) : null}
            </div>
            <SignaturePad strokes={strokes} onChange={setStrokes} labelId={`${id}-signature`} disabled={pending} />
          </div>

          <div className="space-y-1 text-sm text-muted-foreground">
            <p>{t("accept.agreement")}</p>
            <p>{t("recorded")}</p>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending} className="h-11">
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={pending} className="h-11">
              {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("accept.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeclineDialog({ quote, open, onClose }: DialogProps) {
  const t = useTranslations("CustomerPage");
  const id = useId();
  const [comment, setComment] = useState("");
  const { pending, send } = useAnswer(quote, onClose);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send({ decision: "declined", comment });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} noValidate className="grid gap-5">
          <DialogHeader className="space-y-2 pr-6 text-left">
            <DialogTitle>{t("decline.title")}</DialogTitle>
            <DialogDescription>{t("decline.description", { number: quote.number })}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`${id}-comment`}>
              {t("decline.comment")} <span className="font-normal text-muted-foreground">· {t("optional")}</span>
            </Label>
            <Textarea
              id={`${id}-comment`}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              maxLength={MAX_ANSWER_COMMENT_LENGTH}
              rows={4}
              disabled={pending}
            />
          </div>
          <p className="text-sm text-muted-foreground">{t("recorded")}</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending} className="h-11">
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={pending} className="h-11">
              {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("decline.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
