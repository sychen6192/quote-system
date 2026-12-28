"use client";

import { useId, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useForm, type FieldValues, type Path, type Resolver, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { ActionFailure } from "@/actions/types";
import { addUser, createFirstAccount, updateUser, type PasswordLink } from "@/actions/users";
import { copyWithToast } from "@/components/app-shell/copy-text";
import { formatIsoDate } from "@/components/app-shell/format";
import { NewPasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioCards } from "@/components/ui/radio-cards";
import { applyFieldErrors } from "@/lib/form-errors";
import { USER_ROLE_VALUES, firstAccountSchema, newUserSchema } from "@/lib/schemas/user";
import type { UserListItem } from "@/services/users";
import { useSettingsPage } from "./settings-context";
import { fieldClass } from "./settings-form";

type Failure = ActionFailure | { success: false; code: "SELF"; message: string };

/** Shared shape of the dialogs below: a title, a form and its two buttons. */
function FormDialog<T extends FieldValues>({
  form,
  title,
  description,
  submitLabel,
  onSubmit,
  onClose,
  children,
}: {
  form: UseFormReturn<T>;
  title: string;
  description?: string;
  submitLabel: string;
  onSubmit: (values: T) => Promise<void>;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("Settings");
  const { sessionExpired } = useSettingsPage();
  const { isSubmitting } = form.formState;
  const submit = form.handleSubmit(async (values) => {
    try {
      await onSubmit(values);
    } catch (error) {
      // The proxy answers 401 once the session is gone, so the action throws.
      console.error(error);
      sessionExpired();
    }
  });
  return (
    <Dialog open onOpenChange={(open) => !open && !isSubmitting && onClose()}>
      <DialogContent {...(description ? {} : { "aria-describedby": undefined })}>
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

function PersonFields<T extends { name: string; email: string }>({ form }: { form: UseFormReturn<T> }) {
  const t = useTranslations("Settings.users");
  return (
    <>
      <FormField
        control={form.control}
        name={"name" as Path<T>}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("name")}</FormLabel>
            <FormControl>
              <Input {...field} autoComplete="off" className={fieldClass} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name={"email" as Path<T>}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("email")}</FormLabel>
            <FormControl>
              <Input
                {...field}
                type="email"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className={fieldClass}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </>
  );
}

type FirstAccount = { name: string; email: string; password: string };

/** Creates the first account, whose owner is signed in with it straight away. */
export function FirstAccountDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return open ? <FirstAccountForm onClose={() => onOpenChange(false)} /> : null;
}

function FirstAccountForm({ onClose }: { onClose: () => void }) {
  const t = useTranslations("Settings.users");
  const router = useRouter();
  const { sessionExpired } = useSettingsPage();
  const form = useForm<FirstAccount>({
    resolver: zodResolver(firstAccountSchema) as unknown as Resolver<FirstAccount>,
    defaultValues: { name: "", email: "", password: "" },
  });

  const submit = async (values: FirstAccount) => {
    const result = await createFirstAccount(values);
    if (result.success) {
      toast.success(t("first.done"));
      onClose();
      router.refresh();
    } else if (result.code === "UNAUTHORIZED" || result.code === "FORBIDDEN") {
      // Someone else was first: this browser has to sign in like everybody else.
      sessionExpired();
    } else if (result.code !== "VALIDATION" || !applyFieldErrors(form, result.fieldErrors)) {
      toast.error(t("toast.failed"));
    }
  };

  return (
    <FormDialog
      form={form}
      title={t("first.title")}
      description={t("first.description")}
      submitLabel={t("first.submit")}
      onSubmit={submit}
      onClose={onClose}
    >
      <PersonFields form={form} />
      <FormField
        control={form.control}
        name="password"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("password")}</FormLabel>
            <FormControl>
              <NewPasswordInput {...field} className={fieldClass} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialog>
  );
}

type Person = { name: string; email: string; role: UserListItem["role"] };

/** Adds a user (`user` null) or edits one. */
export function UserDialog({
  user,
  isSelf,
  onClose,
  onAdded,
  onFailure,
}: {
  user: UserListItem | null;
  isSelf: boolean;
  onClose: () => void;
  onAdded: (name: string, link: PasswordLink) => void;
  onFailure: (result: Failure) => void;
}) {
  const t = useTranslations("Settings.users");
  const locale = useLocale();
  const router = useRouter();
  const form = useForm<Person>({
    resolver: zodResolver(newUserSchema) as unknown as Resolver<Person>,
    defaultValues: { name: user?.name ?? "", email: user?.email ?? "", role: user?.role ?? "member" },
  });

  const fail = (result: Failure) => {
    if (result.code === "VALIDATION" && applyFieldErrors(form, result.fieldErrors)) return;
    onFailure(result);
  };

  const submit = async (values: Person) => {
    if (user) {
      const result = await updateUser({ id: user.id, ...values });
      if (!result.success) return fail(result);
      toast.success(t("toast.saved"));
      onClose();
    } else {
      const result = await addUser({ ...values, locale });
      if (!result.success) return fail(result);
      onAdded(values.name, result.link);
    }
    router.refresh();
  };

  return (
    <FormDialog
      form={form}
      title={t(user ? "editTitle" : "addTitle")}
      submitLabel={t(user ? "save" : "addSubmit")}
      onSubmit={submit}
      onClose={onClose}
    >
      <PersonFields form={form} />
      {/* Nobody takes their own administrator role away: someone has to keep it. */}
      {isSelf ? null : (
        <FormField
          control={form.control}
          name="role"
          render={({ field }) => (
            <RadioCards
              legend={t("role")}
              name={field.name}
              value={field.value}
              onChange={field.onChange}
              options={USER_ROLE_VALUES.map((role) => ({
                value: role,
                label: t(`roles.${role}`),
                hint: t(`roleHints.${role}`),
              })).reverse()}
            />
          )}
        />
      )}
    </FormDialog>
  );
}

/** Shows a one-time link; it cannot be shown again, only replaced. */
export function PasswordLinkDialog({
  name,
  link,
  onClose,
}: {
  name: string;
  link: PasswordLink;
  onClose: () => void;
}) {
  const t = useTranslations("Settings.users.link");
  const tMail = useTranslations("Errors.mail");
  const tCommon = useTranslations("Common");
  const locale = useLocale();
  const id = useId();
  const [url] = useState(() => `${window.location.origin}/${locale}/join/${link.token}`);
  const failed = link.mail !== "sent" && link.mail !== "off" ? link.mail : null;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader className="text-left">
          <DialogTitle className="pr-8">{t(link.mail === "sent" ? "sentTitle" : "title", { name })}</DialogTitle>
          <DialogDescription>{t("description", { date: formatIsoDate(link.expiresAt, locale) })}</DialogDescription>
        </DialogHeader>
        {failed ? (
          <div role="alert" className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5 text-sm text-warning">
            <p className="font-medium">{t("notSent")}</p>
            <p className="mt-1 text-xs">{tMail(failed)}</p>
          </div>
        ) : null}
        <div className="space-y-2">
          <Label htmlFor={id}>{t("label")}</Label>
          <div className="flex gap-2">
            <Input
              id={id}
              readOnly
              value={url}
              onFocus={(event) => event.target.select()}
              className={fieldClass}
            />
            <Button
              className="h-11 shrink-0 md:h-9"
              onClick={() => void copyWithToast(url, t("copied"), tCommon("copyFailed"))}
            >
              {t("copy")}
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" className="h-11 md:h-9" onClick={onClose}>
            {t("done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
