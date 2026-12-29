// The Email section's form model. Pure, so its rules are unit-tested.
import { z } from "zod";
import { settingsSectionSchemas, type MailTransport, type SmtpSecurity } from "@/lib/settings/schema";
import {
  MAX_SECRET_LENGTH,
  SECRET_NAMES,
  isSameMailServer,
  type SecretName,
  type SecretState,
} from "@/lib/settings/secrets";

export type EmailForm = {
  transport: MailTransport;
  smtpHost: string;
  smtpPort: string;
  smtpSecurity: SmtpSecurity;
  smtpUser: string;
  senderName: string;
  senderEmail: string;
  ccEmails: string[];
  replyTo: string;
} & Record<SecretName, string>;

export type EmailOutput = Omit<EmailForm, "smtpPort"> & { smtpPort: number };

const secret = () => z.string({ error: "invalidText" }).trim().max(MAX_SECRET_LENGTH, "tooLong");

const fields = settingsSectionSchemas.mail.extend({ smtpPassword: secret(), resendApiKey: secret() });

const usable = (state: SecretState) => state === "db" || state === "env";

/** What is stored for the mail server in the form: the password belongs to the saved one only. */
export function passwordState(state: SecretState, savedHost: string, host: string): SecretState {
  return isSameMailServer(savedHost, host) ? state : "none";
}

/** What the chosen way of sending needs, given which credentials are already stored. */
export function emailFormSchema(secrets: Record<SecretName, SecretState>, savedHost: string) {
  return fields.superRefine((values, ctx) => {
    const require = (path: keyof EmailForm) => ctx.addIssue({ code: "custom", path: [path], message: "required" });
    if (values.transport === "smtp") {
      if (values.smtpHost === "") require("smtpHost");
      const stored = passwordState(secrets.smtpPassword, savedHost, values.smtpHost);
      if (values.smtpUser !== "" && values.smtpPassword === "" && !usable(stored)) require("smtpPassword");
    }
    if (values.transport === "resend" && values.resendApiKey === "" && !usable(secrets.resendApiKey)) {
      require("resendApiKey");
    }
  });
}

/** What the form shows once saved: credentials go back to blank. */
export function emailFormValues(output: EmailOutput): EmailForm {
  return {
    ...output,
    smtpPort: String(output.smtpPort),
    ccEmails: [...output.ccEmails],
    smtpPassword: "",
    resendApiKey: "",
  };
}

/** Changed fields split into the credentials (saveSecrets) and the rest (saveSettings). */
export function splitSecrets(changed: readonly string[], output: EmailOutput) {
  const isSecret = (key: string): key is SecretName => (SECRET_NAMES as readonly string[]).includes(key);
  const secrets: Partial<Record<SecretName, string>> = {};
  for (const key of changed) {
    if (isSecret(key) && output[key] !== "") secrets[key] = output[key];
  }
  return { secrets, fields: changed.filter((key) => !isSecret(key)) };
}
