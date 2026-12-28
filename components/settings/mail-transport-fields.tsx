"use client";

import { forwardRef, useState, type ComponentPropsWithoutRef } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useFormContext, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { saveSecrets } from "@/actions/settings";
import { Button } from "@/components/ui/button";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MAIL_TRANSPORTS, SMTP_SECURITIES, type SmtpSecurity } from "@/lib/settings/schema";
import type { SecretName, SecretState } from "@/lib/settings/secrets";
import { cn } from "@/lib/utils";
import { passwordState, type EmailForm } from "./email-form";
import { useSettingsPage } from "./settings-context";
import { fieldClass, SettingsCard, settingsFieldFor } from "./settings-form";

const Field = settingsFieldFor<EmailForm>();

export const GMAIL_HOST = "smtp.gmail.com";
const APP_PASSWORD_URL = "https://myaccount.google.com/apppasswords";
/** The usual port of each encryption setting, so changing one brings the other along. */
const DEFAULT_PORT: Record<SmtpSecurity, string> = { starttls: "587", tls: "465", none: "25" };

export function MailTransportCard() {
  const t = useTranslations("Settings.email");
  const { control, setValue } = useFormContext<EmailForm>();
  const { data } = useSettingsPage();
  const transport = useWatch({ control, name: "transport" });
  const host = useWatch({ control, name: "smtpHost" });

  const useGmail = () => {
    const options = { shouldDirty: true, shouldValidate: true } as const;
    setValue("smtpHost", GMAIL_HOST, options);
    setValue("smtpSecurity", "starttls", options);
    setValue("smtpPort", DEFAULT_PORT.starttls, options);
  };

  return (
    <SettingsCard title={t("transportTitle")}>
      <div className="space-y-5">
        <FormField
          control={control}
          name="transport"
          render={({ field }) => (
            <ToggleGroup
              type="single"
              variant="outline"
              value={field.value}
              onValueChange={(value) => value && field.onChange(value)}
              onBlur={field.onBlur}
              aria-label={t("transportTitle")}
              className="flex-wrap justify-start"
            >
              {MAIL_TRANSPORTS.map((value) => (
                <ToggleGroupItem key={value} value={value} className="h-11 px-4 md:h-9">
                  {t(`transport.${value}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
        />

        {transport === "smtp" ? (
          <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
            <Field section="mail" name="smtpHost" label={t("smtpHost")} className="sm:col-span-2">
              {(field) => (
                <Input
                  {...field}
                  inputMode="url"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="smtp.example.com"
                  className={fieldClass}
                />
              )}
            </Field>
            {host.trim() === "" ? (
              <div className="-mt-3 sm:col-span-2">
                <Button type="button" variant="outline" size="sm" onClick={useGmail} className="h-11 md:h-8">
                  {t("gmailPreset")}
                </Button>
              </div>
            ) : null}
            <Field section="mail" name="smtpSecurity" label={t("smtpSecurity")}>
              {(field) => (
                <SecuritySelect
                  value={field.value}
                  onBlur={field.onBlur}
                  onValueChange={(value) => {
                    field.onChange(value);
                    setValue("smtpPort", DEFAULT_PORT[value], { shouldDirty: true, shouldValidate: true });
                  }}
                />
              )}
            </Field>
            <Field section="mail" name="smtpPort" label={t("smtpPort")}>
              {(field) => (
                <Input {...field} inputMode="numeric" autoComplete="off" className={cn(fieldClass, "tabular-nums")} />
              )}
            </Field>
            <Field section="mail" name="smtpUser" label={t("smtpUser")}>
              {(field) => (
                <Input
                  {...field}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="sales@example.com"
                  className={fieldClass}
                />
              )}
            </Field>
            <SecretField
              name="smtpPassword"
              label={t("smtpPassword")}
              state={passwordState(data.secrets.smtpPassword, String(data.values.mail.smtpHost), host)}
            />
            {host.trim().toLowerCase() === GMAIL_HOST ? (
              <p className="-mt-2 text-sm text-muted-foreground sm:col-span-2">
                {t("gmailHint")}{" "}
                <a
                  href={APP_PASSWORD_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  {t("gmailLink")}
                </a>
              </p>
            ) : null}
          </div>
        ) : null}

        {transport === "resend" ? (
          <SecretField name="resendApiKey" label={t("resendApiKey")} state={data.secrets.resendApiKey} />
        ) : null}
      </div>
    </SettingsCard>
  );
}

/** Takes the id and aria attributes FormControl hands to its child. */
const SecuritySelect = forwardRef<
  HTMLButtonElement,
  Omit<ComponentPropsWithoutRef<typeof SelectTrigger>, "value"> & {
    value: SmtpSecurity;
    onValueChange: (value: SmtpSecurity) => void;
  }
>(function SecuritySelect({ value, onValueChange, className, ...props }, ref) {
  const t = useTranslations("Settings.email.security");
  return (
    <Select value={value} onValueChange={(next) => onValueChange(next as SmtpSecurity)}>
      <SelectTrigger ref={ref} {...props} className={cn(fieldClass, className)}>
        <SelectValue>{t(value)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {SMTP_SECURITIES.map((option) => (
          <SelectItem key={option} value={option} className="py-2">
            {t(option)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
});

/**
 * A credential: never filled in from the server, which only says whether one
 * is stored. Left blank it stays as it is.
 */
function SecretField({ name, label, state }: { name: SecretName; label: string; state: SecretState }) {
  const t = useTranslations("Settings.email.secret");
  const tToast = useTranslations("Settings.toast");
  const router = useRouter();
  const { control } = useFormContext<EmailForm>();
  const { data, sessionExpired, actionThrew } = useSettingsPage();
  const [removing, setRemoving] = useState(false);

  const forget = async () => {
    setRemoving(true);
    try {
      const result = await saveSecrets({ [name]: null });
      if (result.success) {
        toast.success(t("forgotten"), { duration: 2500 });
        router.refresh();
      } else if (result.code === "UNAUTHORIZED") sessionExpired();
      else toast.error(tToast("failed"));
    } catch (error) {
      await actionThrew(error);
    } finally {
      setRemoving(false);
    }
  };

  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className="min-w-0">
          <div className="flex min-h-6 items-center justify-between gap-2">
            <FormLabel>{label}</FormLabel>
            {state === "db" ? (
              <button
                type="button"
                onClick={forget}
                disabled={removing}
                className="relative inline-flex h-6 items-center rounded-md px-1.5 text-xs font-medium text-muted-foreground transition-colors after:absolute after:-inset-x-1 after:-inset-y-3 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:after:-inset-y-1.5"
              >
                {t("forget")}
                <span className="sr-only">{label}</span>
              </button>
            ) : null}
          </div>
          <FormControl>
            <Input
              {...field}
              type="password"
              // Not a sign-in: keeps password managers from filling in the app's own.
              autoComplete="new-password"
              disabled={!data.canStoreSecrets}
              placeholder={state === "db" ? t("saved") : state === "env" ? t("env") : undefined}
              className={fieldClass}
            />
          </FormControl>
          {!data.canStoreSecrets ? (
            <FormDescription>{t("unavailable")}</FormDescription>
          ) : state === "unreadable" ? (
            <FormDescription className="text-warning">{t("unreadable")}</FormDescription>
          ) : null}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
