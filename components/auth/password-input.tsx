"use client";

import { forwardRef, useId, useState, type ComponentProps } from "react";
import { useTranslations } from "next-intl";
import { ArrowBigUpDash, Eye, EyeOff } from "lucide-react";
import { Input } from "@/components/ui/input";
import { MIN_PASSWORD_LENGTH } from "@/lib/schemas/user";
import { cn } from "@/lib/utils";

/** Password field with a show / hide button and a Caps Lock warning. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<ComponentProps<typeof Input>, "type">>(
  function PasswordInput({ className, onBlur, "aria-describedby": describedBy, ...props }, ref) {
    const t = useTranslations("Auth");
    const capsId = useId();
    const [visible, setVisible] = useState(false);
    const [capsLock, setCapsLock] = useState(false);

    return (
      <>
        <div className="relative">
          <Input
            {...props}
            ref={ref}
            type={visible ? "text" : "password"}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby={[describedBy, capsLock ? capsId : null].filter(Boolean).join(" ") || undefined}
            onKeyDown={(event) => setCapsLock(event.getModifierState("CapsLock"))}
            onKeyUp={(event) => setCapsLock(event.getModifierState("CapsLock"))}
            onBlur={(event) => {
              setCapsLock(false);
              onBlur?.(event);
            }}
            className={cn("pr-11", className)}
          />
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            aria-label={t("showPassword")}
            aria-pressed={visible}
            aria-controls={props.id}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {visible ? (
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
        {capsLock ? (
          <p id={capsId} className="flex items-center gap-1.5 text-xs font-medium text-warning">
            <ArrowBigUpDash className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t("capsLock")}
          </p>
        ) : null}
      </>
    );
  }
);

/** PasswordInput for choosing one: says how long it has to be. */
export const NewPasswordInput = forwardRef<HTMLInputElement, ComponentProps<typeof PasswordInput>>(
  function NewPasswordInput({ "aria-describedby": describedBy, ...props }, ref) {
    const t = useTranslations("Auth");
    const hintId = useId();
    return (
      <>
        <PasswordInput
          {...props}
          ref={ref}
          autoComplete="new-password"
          aria-describedby={[hintId, describedBy].filter(Boolean).join(" ")}
        />
        <p id={hintId} className="text-[0.8rem] text-muted-foreground">
          {t("passwordHint", { min: MIN_PASSWORD_LENGTH })}
        </p>
      </>
    );
  }
);
