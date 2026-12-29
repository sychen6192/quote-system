"use client";

import { forwardRef, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AlertCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Link } from "@/navigation";

/** Submit button of a plain HTML form: a spinner until the browser has the next page. */
export function PlainSubmitButton({ pending, label }: { pending: boolean; label: string }) {
  return (
    <Button type="submit" className="h-11 w-full text-base shadow-card" disabled={pending}>
      {pending ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
      {label}
    </Button>
  );
}

/** The other way on from a form, below its button. */
export function AuthLink({ label, ...props }: { label: string } & ComponentProps<typeof Link>) {
  return (
    <div className="flex justify-center">
      <Link
        {...props}
        className="-my-2 inline-flex min-h-11 items-center rounded-sm px-2 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {label}
      </Link>
    </div>
  );
}

/** Coming back with the back button restores the page from the bfcache, spinner included: clear it. */
export function useSubmitting() {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const onPageShow = () => setPending(false);
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);
  return { pending, onSubmit: () => setPending(true) };
}

const EMAIL_KEY = "qs:login-email";

/** The address typed last, kept for this tab only: every answer from the server is a new page. */
export function recallEmail(): string {
  try {
    return window.sessionStorage.getItem(EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

export function rememberEmail(email: string) {
  try {
    window.sessionStorage.setItem(EMAIL_KEY, email);
  } catch {
    // Storage is off: it just has to be typed again.
  }
}

/** The email address people sign in with; an error goes below it, as `children`. */
export const EmailField = forwardRef<HTMLInputElement, ComponentProps<typeof Input> & { children?: ReactNode }>(
  function EmailField({ children, ...props }, ref) {
    const t = useTranslations("Auth");
    return (
      <div className="space-y-2">
        <label htmlFor="email" className="text-sm font-medium leading-none">
          {t("emailLabel")}
        </label>
        <Input
          ref={ref}
          id="email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          autoFocus
          maxLength={254}
          className="h-11 text-base"
          {...props}
        />
        {children}
      </div>
    );
  }
);

export function AuthError({ id, children }: { id: string; children: string | null }) {
  if (!children) return null;
  return (
    <p
      id={id}
      role="alert"
      className="flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
