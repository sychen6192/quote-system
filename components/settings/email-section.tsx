"use client";

import { useCallback, useId, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useWatch } from "react-hook-form";
import { saveSecrets } from "@/actions/settings";
import { MAX_CC_EMAILS, type MailTransport, type SmtpSecurity } from "@/lib/settings/schema";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { emailFormSchema, emailFormValues, splitSecrets, type EmailForm, type EmailOutput } from "./email-form";
import { EmailChipsInput } from "./email-chips-input";
import { MailTransportCard } from "./mail-transport-fields";
import { buildSectionPatch } from "./model";
import { useSettingsPage } from "./settings-context";
import { TestEmailCard } from "./test-email-card";
import {
  fieldClass,
  SaveBar,
  saveSections,
  SectionFormProvider,
  SectionHeading,
  SettingsCard,
  settingsFieldFor,
  useSettingsForm,
} from "./settings-form";

const Field = settingsFieldFor<EmailForm>();

export function EmailSection() {
  const t = useTranslations("Settings.email");
  const headingId = useId();
  const { data } = useSettingsPage();
  const m = data.values.mail;
  const senderIsDefault = data.meta.mail.senderEmail?.source === "default";
  const resendSender = String(data.meta.mail.senderEmail?.fallback ?? "");

  const initial = useMemo<EmailForm>(
    () => ({
      transport: m.transport as MailTransport,
      smtpHost: String(m.smtpHost),
      smtpPort: String(m.smtpPort),
      smtpSecurity: m.smtpSecurity as SmtpSecurity,
      smtpUser: String(m.smtpUser),
      // Never sent by the server: blank means "leave the stored one".
      smtpPassword: "",
      resendApiKey: "",
      senderName: String(m.senderName),
      // Resend's shared test sender is the fallback, not a value to edit.
      senderEmail: senderIsDefault ? "" : String(m.senderEmail),
      ccEmails: Array.isArray(m.ccEmails) ? [...m.ccEmails] : [],
      replyTo: String(m.replyTo),
    }),
    [m, senderIsDefault]
  );

  // An address typed into the CC field but not added yet: Save must not stay
  // disabled, and Discard clears it (remounting the field).
  const [ccPending, setCcPending] = useState(false);
  const [ccKey, setCcKey] = useState(0);
  const clearCcDraft = useCallback(() => {
    setCcPending(false);
    setCcKey((key) => key + 1);
  }, []);

  const schema = useMemo(() => emailFormSchema(data.secrets, String(m.smtpHost)), [data.secrets, m.smtpHost]);
  const { form, formRef, submit, saving, isDirty, discard, api } = useSettingsForm<EmailForm, EmailOutput>({
    tab: "email",
    schema,
    initial,
    toForm: emailFormValues,
    save: async (output, changed) => {
      const { secrets, fields } = splitSecrets(changed, output);
      if (Object.keys(secrets).length > 0) {
        const result = await saveSecrets(secrets, output.smtpHost);
        if (!result.success) return result;
      }
      return saveSections([["mail", buildSectionPatch("mail", fields, output)]]);
    },
    pendingInput: ccPending,
    onDiscard: clearCcDraft,
  });
  const transport = useWatch({ control: form.control, name: "transport" });
  const smtpUser = useWatch({ control: form.control, name: "smtpUser" });
  const senderPlaceholder = { none: "sales@example.com", smtp: smtpUser, resend: resendSender }[transport];

  return (
    <section aria-labelledby={headingId} className="space-y-5">
      <SectionHeading id={headingId} title={t("title")} />

      <p
        className={cn(
          "rounded-xl border px-4 py-3 text-sm font-semibold",
          data.mailEnabled
            ? "border-success/40 bg-success/10 text-success"
            : "border-warning/50 bg-warning/10 text-warning"
        )}
      >
        {data.mailEnabled ? t("statusOn") : m.transport === "none" ? t("statusOff") : t("statusIncomplete")}
      </p>

      <SectionFormProvider api={api}>
        <Form {...form}>
          <form ref={formRef} onSubmit={submit} noValidate className="space-y-4">
            <MailTransportCard />
            <SettingsCard title={t("senderTitle")}>
              <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
                <Field
                  section="mail"
                  name="senderName"
                  label={t("senderName")}
                >
                  {(field) => (
                    <Input
                      {...field}
                      autoComplete="organization"
                      placeholder={data.companyName}
                      className={fieldClass}
                    />
                  )}
                </Field>
                <Field
                  section="mail"
                  name="senderEmail"
                  label={t("senderEmail")}
                  description={transport === "none" ? undefined : t(`senderHint.${transport}`)}
                >
                  {(field) => (
                    <Input
                      {...field}
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      placeholder={senderPlaceholder}
                      className={fieldClass}
                    />
                  )}
                </Field>
                <Field
                  section="mail"
                  name="replyTo"
                  label={t("replyTo")}
                >
                  {(field) => (
                    <Input
                      {...field}
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      placeholder="sales@example.com"
                      className={fieldClass}
                    />
                  )}
                </Field>
                <Field
                  section="mail"
                  name="ccEmails"
                  label={t("ccEmails")}
                  description={t("ccEmailsHint", { max: MAX_CC_EMAILS })}
                  className="sm:col-span-2"
                >
                  {(field) => (
                    <EmailChipsInput
                      key={ccKey}
                      onPendingChange={setCcPending}
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      name={field.name}
                      ref={field.ref}
                      placeholder={t("ccPlaceholder")}
                    />
                  )}
                </Field>
              </div>
            </SettingsCard>
            <SaveBar dirty={isDirty} saving={saving} onDiscard={discard} />
          </form>
        </Form>
      </SectionFormProvider>

      {data.mailEnabled ? <TestEmailCard unsaved={isDirty} /> : null}
    </section>
  );
}
