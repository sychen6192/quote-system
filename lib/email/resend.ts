import "server-only";
import { formatAddress } from "./address";
import type { MailFailureReason, MailMessage, SendMailResult } from "./types";

// The one Resend endpoint this app needs (https://resend.com/docs/api-reference/emails/send-email).
const ENDPOINT = "https://api.resend.com/emails";
const TIMEOUT_MS = 30_000;

function failureReason(status: number, name: string, message: string): MailFailureReason {
  if (status === 429 || /quota|rate_limit/.test(name)) return "quota";
  if (status === 401 || /api_key/.test(name)) return "auth";
  if (status === 413) return "tooLarge";
  // 403 validation_error: "The example.com domain is not verified", or the
  // shared test sender used for anyone but the account's owner.
  if (/from_address|domain is not verified|testing emails/i.test(`${name} ${message}`)) return "sender";
  if (/\bto\b.*(field|address)|recipient/i.test(message)) return "recipient";
  return "rejected";
}

export async function sendViaResend(apiKey: string, message: MailMessage): Promise<SendMailResult> {
  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: formatAddress(message.from),
        to: message.to,
        cc: message.cc?.length ? message.cc : undefined,
        reply_to: message.replyTo || undefined,
        subject: message.subject,
        html: message.html,
        text: message.text,
        attachments: message.attachments?.map(({ filename, content, contentType }) => ({
          filename,
          content: Buffer.from(content.buffer, content.byteOffset, content.byteLength).toString("base64"),
          content_type: contentType,
        })),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    return { ok: false, reason: "connection", detail: error instanceof Error ? error.message : String(error) };
  }
  if (response.ok) return { ok: true, refused: [] };

  const body = (await response.json().catch(() => null)) as { name?: unknown; message?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name : "";
  const text = typeof body?.message === "string" ? body.message : "";
  return {
    ok: false,
    reason: failureReason(response.status, name, text),
    detail: [response.status, name, text].filter(Boolean).join(" ").slice(0, 300),
  };
}
