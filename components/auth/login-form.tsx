"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import {
  AuthError,
  AuthLink,
  EmailField,
  PlainSubmitButton,
  recallEmail,
  rememberEmail,
  useSubmitting,
} from "./form-parts";
import { PasswordInput } from "./password-input";

export type LoginError = "invalid" | "throttled" | "config";

export type LoginFormProps = {
  locale: string;
  /** Same-site path to return to after signing in (already sanitised). */
  next: string;
  /** People have their own account: ask for the email address too. */
  accounts: boolean;
  /** People can have a link for a new password sent to them. */
  canReset: boolean;
  error?: LoginError | null;
  /** Minutes until a throttled client may try again. */
  retryMinutes?: number;
};

const ERROR_ID = "login-error";
/**
 * A plain HTML form POST to /api/auth/login: it works before (or without)
 * JavaScript, and the route answers with a 303 back here or to `next`.
 */
export function LoginForm({ locale, next, accounts, canReset, error, retryMinutes }: LoginFormProps) {
  const t = useTranslations("Auth");
  const { pending, onSubmit } = useSubmitting();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = emailRef.current;
    if (!error || !input || input.value) return;
    input.value = recallEmail();
    if (input.value) passwordRef.current?.focus();
  }, [error]);

  const message =
    error === "throttled"
      ? t("errors.throttled", { minutes: retryMinutes ?? 15 })
      : error === "invalid"
        ? t(canReset ? "errors.invalidLogin" : accounts ? "errors.invalidAccount" : "errors.invalid")
        : error === "config"
          ? t("errors.config")
          : null;
  const keepEmail = () => {
    if (emailRef.current) rememberEmail(emailRef.current.value);
  };
  const errorProps = {
    "aria-invalid": error === "invalid" ? true : undefined,
    "aria-describedby": message ? ERROR_ID : undefined,
  } as const;

  return (
    <form
      method="post"
      action="/api/auth/login"
      onSubmit={() => {
        keepEmail();
        onSubmit();
      }}
      className="space-y-5"
    >
      {accounts ? (
        <EmailField ref={emailRef} {...errorProps} />
      ) : null}

      <div className="space-y-2">
        <label htmlFor="password" className="text-sm font-medium leading-none">
          {t("passwordLabel")}
        </label>
        <PasswordInput
          ref={passwordRef}
          id="password"
          name="password"
          autoComplete="current-password"
          required
          autoFocus={!accounts}
          maxLength={1024}
          className="h-11 text-base"
          {...errorProps}
        />
        <AuthError id={ERROR_ID}>{message}</AuthError>
      </div>

      <PlainSubmitButton pending={pending} label={pending ? t("submitting") : t("submit")} />

      {canReset ? <AuthLink href="/forgot-password" onClick={keepEmail} label={t("forgot.link")} /> : null}

      {/* Last, so the visible fields are not offset by space-y. */}
      <input type="hidden" name="next" value={next} />
      <input type="hidden" name="locale" value={locale} />
      {accounts ? null : (
        // Password-only form: a username lets password managers save the entry.
        <input
          type="text"
          name="username"
          autoComplete="username"
          value="quote-system"
          readOnly
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
        />
      )}
    </form>
  );
}
