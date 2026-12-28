"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useForm, type FieldValues, type Resolver, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { changePassword, signOutOtherDevices, updateProfile } from "@/actions/account";
import type { ActionResult } from "@/actions/types";
import { reloadForSignIn } from "@/components/app-shell/session";
import { NewPasswordInput, PasswordInput } from "@/components/auth/password-input";
import { SettingsCard } from "@/components/settings/settings-form";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import type { UserRole } from "@/lib/auth/accounts";
import { applyFieldErrors } from "@/lib/form-errors";
import { passwordChangeSchema, userNameSchema } from "@/lib/schemas/user";

const FIELD = "h-11 md:h-9";

/** Runs an action on the own account; false (and a message) unless it worked. */
function useAccountAction() {
  const t = useTranslations("Account.toast");
  const tCommon = useTranslations("Common");
  return async <T extends FieldValues>(
    work: () => Promise<ActionResult>,
    done: "saved" | "passwordChanged" | "othersSignedOut",
    form?: UseFormReturn<T>
  ): Promise<boolean> => {
    let result: ActionResult;
    try {
      result = await work();
    } catch (error) {
      // The proxy answers 401 once the session is gone, so the action throws.
      console.error(error);
      reloadForSignIn(tCommon("sessionExpired"));
      return false;
    }
    if (result.success) {
      toast.success(t(done));
      return true;
    }
    if (result.code === "UNAUTHORIZED") reloadForSignIn(tCommon("sessionExpired"));
    else if (result.code === "RATE_LIMITED") {
      toast.error(t("rateLimited", { minutes: Math.max(1, Math.ceil(result.retryAfterMs / 60_000)) }));
    } else if (result.code !== "VALIDATION" || !form || !applyFieldErrors(form, result.fieldErrors)) {
      toast.error(t("failed"));
    }
    return false;
  };
}

function SubmitButton({ pending, label }: { pending: boolean; label: string }) {
  return (
    <Button type="submit" className="h-11 md:h-9" disabled={pending}>
      {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
      {label}
    </Button>
  );
}

export function AccountView({ user }: { user: { name: string; email: string; role: UserRole } }) {
  return (
    <div className="mt-5 grid max-w-4xl items-start gap-4 md:mt-8 lg:grid-cols-2">
      <ProfileCard user={user} />
      <PasswordCard email={user.email} />
      <DevicesCard />
    </div>
  );
}

function ProfileCard({ user }: { user: { name: string; email: string; role: UserRole } }) {
  const t = useTranslations("Account");
  const tRoles = useTranslations("Settings.users.roles");
  const router = useRouter();
  const run = useAccountAction();
  const form = useForm<{ name: string }>({
    resolver: zodResolver(z.object({ name: userNameSchema })) as unknown as Resolver<{ name: string }>,
    values: { name: user.name },
  });
  const submit = form.handleSubmit(async (values) => {
    if (await run(() => updateProfile(values), "saved", form)) router.refresh();
  });
  return (
    <SettingsCard title={t("profileTitle")} headingLevel="h2">
      <Form {...form}>
        <form onSubmit={submit} noValidate className="space-y-5">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("name")}</FormLabel>
                <FormControl>
                  <Input {...field} autoComplete="name" className={FIELD} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">{t("email")}</dt>
            <dd className="break-all font-medium">{user.email}</dd>
            <dt className="text-muted-foreground">{t("role")}</dt>
            <dd className="font-medium">{tRoles(user.role)}</dd>
          </dl>
          <SubmitButton pending={form.formState.isSubmitting} label={t("save")} />
        </form>
      </Form>
    </SettingsCard>
  );
}

const NO_PASSWORDS = { current: "", next: "" };

function PasswordCard({ email }: { email: string }) {
  const t = useTranslations("Account");
  const run = useAccountAction();
  const form = useForm<typeof NO_PASSWORDS>({
    resolver: zodResolver(passwordChangeSchema) as unknown as Resolver<typeof NO_PASSWORDS>,
    defaultValues: NO_PASSWORDS,
  });
  const submit = form.handleSubmit(async (values) => {
    if (await run(() => changePassword(values), "passwordChanged", form)) form.reset(NO_PASSWORDS);
  });
  return (
    <SettingsCard title={t("passwordTitle")} headingLevel="h2">
      <Form {...form}>
        <form onSubmit={submit} noValidate className="space-y-5">
          {/* So a password manager updates the right entry. */}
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
          <FormField
            control={form.control}
            name="current"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("currentPassword")}</FormLabel>
                <FormControl>
                  <PasswordInput {...field} autoComplete="current-password" className={FIELD} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="next"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t("newPassword")}</FormLabel>
                <FormControl>
                  <NewPasswordInput {...field} className={FIELD} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <SubmitButton pending={form.formState.isSubmitting} label={t("changePassword")} />
        </form>
      </Form>
    </SettingsCard>
  );
}

function DevicesCard() {
  const t = useTranslations("Account");
  const run = useAccountAction();
  const [pending, setPending] = useState(false);
  const signOutOthers = async () => {
    setPending(true);
    await run(signOutOtherDevices, "othersSignedOut");
    setPending(false);
  };
  return (
    <SettingsCard title={t("devicesTitle")} headingLevel="h2">
      <p className="text-sm text-muted-foreground">{t("devicesHint")}</p>
      <Button variant="outline" className="mt-4 h-11 md:h-9" disabled={pending} onClick={() => void signOutOthers()}>
        {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
        {t("signOutOthers")}
      </Button>
    </SettingsCard>
  );
}
