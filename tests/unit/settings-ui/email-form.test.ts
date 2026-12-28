import { emailFormSchema, emailFormValues, splitSecrets, type EmailForm } from "@/components/settings/email-form";
import type { SecretName, SecretState } from "@/lib/settings/secrets";

const values: EmailForm = {
  transport: "none",
  smtpHost: "",
  smtpPort: "587",
  smtpSecurity: "starttls",
  smtpUser: "",
  smtpPassword: "",
  resendApiKey: "",
  senderName: "",
  senderEmail: "",
  ccEmails: [],
  replyTo: "",
};
const states = (overrides: Partial<Record<SecretName, SecretState>> = {}) => ({
  smtpPassword: "none" as SecretState,
  resendApiKey: "none" as SecretState,
  ...overrides,
});

function errors(overrides: Partial<EmailForm>, secrets = states()) {
  const result = emailFormSchema(secrets).safeParse({ ...values, ...overrides });
  return result.success ? {} : Object.fromEntries(result.error.issues.map((i) => [i.path.join("."), i.message]));
}

describe("emailFormSchema", () => {
  it.each<[string, Partial<EmailForm>, Partial<Record<SecretName, SecretState>>, Record<string, string>]>([
    ["mail off needs nothing", {}, {}, {}],
    ["SMTP needs a host", { transport: "smtp" }, {}, { smtpHost: "required" }],
    ["a relay without sign-in", { transport: "smtp", smtpHost: "relay" }, {}, {}],
    ["a user needs a password", { transport: "smtp", smtpHost: "h", smtpUser: "u" }, {}, { smtpPassword: "required" }],
    ["unless one is saved", { transport: "smtp", smtpHost: "h", smtpUser: "u" }, { smtpPassword: "db" }, {}],
    ["or set in .env", { transport: "smtp", smtpHost: "h", smtpUser: "u" }, { smtpPassword: "env" }, {}],
    ["one that cannot be read is asked for again", { transport: "smtp", smtpHost: "h", smtpUser: "u" }, { smtpPassword: "unreadable" }, { smtpPassword: "required" }],
    ["Resend needs a key", { transport: "resend" }, {}, { resendApiKey: "required" }],
    ["Resend with a typed key", { transport: "resend", resendApiKey: "re_1" }, {}, {}],
    ["a bad host and port", { transport: "smtp", smtpHost: "https://x", smtpPort: "0" }, {}, { smtpHost: "invalidHost", smtpPort: "invalidPort" }],
  ])("%s", (_label, overrides, secrets, expected) => {
    expect(errors(overrides, states(secrets))).toEqual(expected);
  });
});

describe("saving", () => {
  const output = { ...values, smtpPort: 465, smtpPassword: "p@ss" };

  it("sends credentials apart from the other fields", () => {
    expect(splitSecrets(["smtpHost", "smtpPassword", "resendApiKey"], output)).toEqual({
      secrets: { smtpPassword: "p@ss" },
      fields: ["smtpHost"],
    });
  });

  it("empties the credential fields afterwards", () => {
    expect(emailFormValues(output)).toEqual({ ...values, smtpPort: "465" });
  });
});
