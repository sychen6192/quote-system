"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { userEmailSchema } from "@/lib/schemas/user";
import {
  AuthError,
  AuthLink,
  EmailField,
  PlainSubmitButton,
  recallEmail,
  rememberEmail,
  useSubmitting,
} from "./form-parts";

const ERROR_ID = "forgot-error";

/** Plain HTML form POST to /api/auth/forgot: asks for a link to choose a new password. */
export function ForgotForm({ locale, error: serverError }: { locale: string; /** already translated */ error: string | null }) {
  const t = useTranslations("Auth");
  const tValidation = useTranslations("Validation");
  const { pending, onSubmit } = useSubmitting();
  const emailRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState(serverError);

  // What was typed on the sign-in page, or here before the server answered.
  useEffect(() => {
    const input = emailRef.current;
    if (input && !input.value) input.value = recallEmail();
  }, []);

  /** The server checks again; this only answers sooner, and not in the browser's language. */
  const submit = (event: FormEvent<HTMLFormElement>) => {
    const typed = emailRef.current?.value ?? "";
    rememberEmail(typed);
    const checked = userEmailSchema.safeParse(typed);
    if (checked.success) return onSubmit();
    event.preventDefault();
    setError(tValidation(checked.error.issues[0].message as never));
    emailRef.current?.focus();
  };

  return (
    <form method="post" action="/api/auth/forgot" noValidate onSubmit={submit} className="space-y-5">
      <EmailField
        ref={emailRef}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? ERROR_ID : undefined}
      >
        <AuthError id={ERROR_ID}>{error}</AuthError>
      </EmailField>
      <PlainSubmitButton pending={pending} label={t("forgot.submit")} />
      <AuthLink href="/login" label={t("toLogin")} />
      <input type="hidden" name="locale" value={locale} />
    </form>
  );
}
