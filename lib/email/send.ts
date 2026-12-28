import "server-only";
import type { EffectiveSettings } from "@/lib/settings/types";
import { sendViaResend } from "./resend";
import { sendViaSmtp } from "./smtp";
import type { MailMessage, SendMailResult } from "./types";

/**
 * Sends a message the way Settings says to. The sender is always the
 * configured one; callers check `mail.enabled` first to tell "not set up"
 * from "failed".
 */
export async function sendMail(
  mail: EffectiveSettings["mail"],
  message: Omit<MailMessage, "from">
): Promise<SendMailResult> {
  const full: MailMessage = { ...message, from: { name: mail.senderName, email: mail.senderEmail } };
  switch (mail.transport) {
    case "smtp":
      return sendViaSmtp(mail.smtp, full);
    case "resend":
      return sendViaResend(mail.apiKey, full);
    case "none":
      return { ok: false, reason: "connection", detail: "Email is not configured" };
  }
}
