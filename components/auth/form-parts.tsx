"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Submit button of a plain HTML form: a spinner until the browser has the next page. */
export function PlainSubmitButton({ pending, label }: { pending: boolean; label: string }) {
  return (
    <Button type="submit" className="h-11 w-full text-base shadow-card" disabled={pending}>
      {pending ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
      {label}
    </Button>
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
