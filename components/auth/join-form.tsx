"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { newPasswordSchema } from "@/lib/schemas/user";
import { AuthError, PlainSubmitButton, useSubmitting } from "./form-parts";
import { NewPasswordInput } from "./password-input";

const ERROR_ID = "join-error";

/** Plain HTML form POST to /api/auth/setup: chooses the password a one-time link is for. */
export function JoinForm({
  locale,
  token,
  email,
  error: serverError,
}: {
  locale: string;
  token: string;
  email: string;
  /** already translated */
  error: string | null;
}) {
  const t = useTranslations("Auth");
  const tValidation = useTranslations("Validation");
  const { pending, onSubmit } = useSubmitting();
  const [error, setError] = useState(serverError);

  /** The server checks again; this only answers sooner, and not in the browser's language. */
  const submit = (event: FormEvent<HTMLFormElement>) => {
    const field = event.currentTarget.elements.namedItem("password") as HTMLInputElement;
    const checked = newPasswordSchema.safeParse(field.value);
    if (checked.success) return onSubmit();
    event.preventDefault();
    setError(tValidation(checked.error.issues[0].message as never));
    field.focus();
  };

  return (
    <form method="post" action="/api/auth/setup" noValidate onSubmit={submit} className="space-y-5">
      <div className="space-y-2">
        <label htmlFor="password" className="text-sm font-medium leading-none">
          {t("join.passwordLabel")}
        </label>
        <NewPasswordInput
          id="password"
          name="password"
          required
          autoFocus
          className="h-11 text-base"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? ERROR_ID : undefined}
        />
        <AuthError id={ERROR_ID}>{error}</AuthError>
      </div>

      <PlainSubmitButton pending={pending} label={t("join.submit")} />

      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="locale" value={locale} />
      {/* So a password manager saves the new password for the right account. */}
      <input
        type="text"
        name="username"
        autoComplete="username"
        value={email}
        readOnly
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      />
    </form>
  );
}
