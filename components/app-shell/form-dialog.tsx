"use client";

import type { ReactNode, RefObject } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Form } from "@/components/ui/form";

export type FormDialogProps<T extends FieldValues> = {
  form: UseFormReturn<T>;
  title: string;
  description?: string;
  submitLabel: string;
  onSubmit: (values: T) => Promise<void>;
  onClose: () => void;
  onSessionExpired: () => void;
  /** Where focus goes afterwards, when what opened the dialog is gone (a menu item). */
  returnFocusRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
};

/** A dialog that is a form: a title, its fields and two buttons. */
export function FormDialog<T extends FieldValues>({
  form,
  title,
  description,
  submitLabel,
  onSubmit,
  onClose,
  onSessionExpired,
  returnFocusRef,
  children,
}: FormDialogProps<T>) {
  const t = useTranslations("Common");
  const { isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    try {
      await onSubmit(values);
    } catch (error) {
      // The proxy answers 401 once the session is gone, so the action throws.
      console.error(error);
      onSessionExpired();
    }
  });
  return (
    <Dialog open onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent
        {...(description ? {} : { "aria-describedby": undefined })}
        onCloseAutoFocus={(event) => {
          if (!returnFocusRef?.current?.isConnected) return;
          event.preventDefault();
          returnFocusRef.current.focus();
        }}
      >
        <Form {...form}>
          <form onSubmit={submit} noValidate className="space-y-5">
            <DialogHeader className="text-left">
              <DialogTitle className="pr-8">{title}</DialogTitle>
              {description ? <DialogDescription>{description}</DialogDescription> : null}
            </DialogHeader>
            {children}
            <DialogFooter className="gap-2 sm:space-x-0">
              <Button type="button" variant="outline" className="h-11 md:h-9" disabled={isSubmitting} onClick={onClose}>
                {t("cancel")}
              </Button>
              <Button type="submit" className="h-11 md:h-9" disabled={isSubmitting}>
                {isSubmitting ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {submitLabel}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
