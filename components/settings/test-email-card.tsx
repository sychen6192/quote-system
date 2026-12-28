"use client";

import { useId, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { sendTestEmail, type TestEmailResult } from "@/actions/test-email";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useSettingsPage } from "./settings-context";
import { fieldClass, SettingsCard } from "./settings-form";

type Outcome = { ok: boolean; text: string; detail?: string };

/** Sends one message with the saved settings and shows what the mail server answered. */
export function TestEmailCard({ unsaved }: { unsaved: boolean }) {
  const t = useTranslations("Settings.email.test");
  const tMail = useTranslations("Errors.mail");
  const tv = useTranslations("Validation");
  const tSettings = useTranslations("Settings");
  const tCommon = useTranslations("Common");
  const locale = useLocale();
  const { data, sessionExpired, actionThrew } = useSettingsPage();
  const id = useId();
  const [to, setTo] = useState(data.testRecipient);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const describe = (result: Exclude<TestEmailResult, { success: true }>): Outcome | null => {
    switch (result.code) {
      case "UNAUTHORIZED":
        sessionExpired();
        return null;
      case "VALIDATION":
        setError(result.fieldErrors.to?.[0] ?? "invalidEmail");
        return null;
      case "RATE_LIMITED":
        return {
          ok: false,
          text: t("rateLimited", { minutes: Math.max(1, Math.ceil(result.retryAfterMs / 60_000)) }),
        };
      case "SEND_FAILED":
        return { ok: false, text: tMail(result.reason), detail: result.detail };
      case "MAIL_DISABLED":
        return { ok: false, text: tSettings("email.statusOff") };
      default:
        return { ok: false, text: tCommon("failed") };
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending || unsaved) return;
    const recipient = to.trim();
    if (!recipient) {
      setError("required");
      return;
    }
    setError(null);
    setOutcome(null);
    setPending(true);
    try {
      const result = await sendTestEmail({ to: recipient, locale });
      setOutcome(result.success ? { ok: true, text: t("sent", { email: recipient }) } : describe(result));
    } catch (cause) {
      await actionThrew(cause);
    } finally {
      setPending(false);
    }
  };

  return (
    <SettingsCard title={t("title")}>
      <form onSubmit={submit} noValidate className="space-y-3">
        <div className="space-y-2">
          <Label htmlFor={`${id}-to`}>{t("to")}</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={`${id}-to`}
              type="email"
              inputMode="email"
              autoComplete="email"
              value={to}
              onChange={(event) => {
                setTo(event.target.value);
                setError(null);
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-error` : undefined}
              className={cn(fieldClass, "sm:max-w-sm")}
            />
            <Button type="submit" variant="outline" disabled={pending || unsaved} className="h-11 md:h-9">
              {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {pending ? t("sending") : t("submit")}
            </Button>
          </div>
          <FieldError id={`${id}-error`}>{error ? tv(error) : null}</FieldError>
        </div>
        {unsaved ? <p className="text-sm text-muted-foreground">{t("saveFirst")}</p> : null}
        <div role="status">
          {outcome ? (
            <div
              className={cn(
                "rounded-lg border px-3 py-2.5 text-sm",
                outcome.ok
                  ? "border-success/40 bg-success/10 text-success"
                  : "border-destructive/40 bg-destructive/10 text-destructive"
              )}
            >
              <p className="font-medium">{outcome.text}</p>
              {outcome.detail ? (
                <p className="mt-1 break-words text-xs">{t("serverSaid", { detail: outcome.detail })}</p>
              ) : null}
            </div>
          ) : null}
        </div>
      </form>
    </SettingsCard>
  );
}
