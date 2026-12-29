import "server-only";
import { createTransport } from "nodemailer";
import type { EffectiveSettings } from "@/lib/settings/types";
import type { MailFailureReason, MailMessage, SendMailResult } from "./types";

/** An empty user means no sign-in (a relay on the local network). */
export type SmtpConfig = EffectiveSettings["mail"]["smtp"];

/** Someone is waiting for the Send button: give up well before a proxy would. */
const CONNECT_TIMEOUT_MS = 10_000;
const IDLE_TIMEOUT_MS = 30_000;

const TLS_ERROR_CODE = /^(ERR_TLS|ERR_SSL|EPROTO|CERT_|SELF_SIGNED|DEPTH_ZERO|UNABLE_TO_|HOSTNAME_MISMATCH)/;

type SmtpError = Partial<{
  code: string;
  originalCode: string;
  command: string;
  response: string;
  responseCode: number;
  message: string;
}>;

export function smtpFailureReason(error: unknown): MailFailureReason {
  const e = (error ?? {}) as SmtpError;
  const reply = e.response ?? "";
  const status = e.responseCode ?? 0;

  if (e.code === "EAUTH" || e.code === "ENOAUTH" || [530, 534, 535, 538].includes(status)) return "auth";
  if (e.code === "ETLS" || TLS_ERROR_CODE.test(e.originalCode ?? "") || TLS_ERROR_CODE.test(e.code ?? "")) {
    return "tls";
  }
  if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "EPROTOCOL"].includes(e.code ?? "") && status === 0) {
    return "connection";
  }
  // Gmail answers "550 5.4.5 Daily user sending limit exceeded".
  if (/\b[45]\.4\.5\b|quota|too many|rate.?limit|sending limit/i.test(reply)) return "quota";
  if (status === 552 || /\b5\.3\.4\b/.test(reply) || /size larger than allowed/i.test(e.message ?? "")) return "tooLarge";
  if (e.command === "RCPT TO") return "recipient";
  // Exchange accepts MAIL FROM and only refuses the finished message.
  if (e.command === "MAIL FROM" || /SendAsDenied|not allowed to send as/i.test(reply)) return "sender";
  return "rejected";
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 300);
}

/** Sends one message over its own connection (volumes here are a few a day). */
export async function sendViaSmtp(config: SmtpConfig, message: MailMessage): Promise<SendMailResult> {
  const transport = createTransport({
    host: config.host,
    port: config.port,
    secure: config.security === "tls",
    requireTLS: config.security === "starttls",
    ignoreTLS: config.security === "none",
    auth: config.user ? { user: config.user, pass: config.password } : undefined,
    connectionTimeout: CONNECT_TIMEOUT_MS,
    greetingTimeout: CONNECT_TIMEOUT_MS,
    dnsTimeout: CONNECT_TIMEOUT_MS,
    socketTimeout: IDLE_TIMEOUT_MS,
    // Messages are built from database text: never let one name a file or URL to read.
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  try {
    const info = await transport.sendMail({
      from: { name: message.from.name.replace(/[\r\n]+/g, " ").trim(), address: message.from.email },
      to: message.to,
      cc: message.cc?.length ? message.cc : undefined,
      replyTo: message.replyTo || undefined,
      subject: message.subject,
      html: message.html,
      text: message.text,
      attachments: message.attachments?.map(({ filename, content, contentType }) => ({
        filename,
        content: Buffer.from(content.buffer, content.byteOffset, content.byteLength),
        contentType,
      })),
    });
    // The server took the message for some recipients only. A copy reaching
    // a colleague is no success when the customer's address was refused.
    const rejected = info.rejected.map((address) => address.toLowerCase());
    const refused = (addresses: string[] = []) => addresses.filter((address) => rejected.includes(address.toLowerCase()));
    if (refused(message.to).length > 0) {
      const why = info.rejectedErrors?.[0]?.message ?? `refused: ${rejected.join(", ")}`;
      return { ok: false, reason: "recipient", detail: oneLine(why) };
    }
    return { ok: true, refused: refused(message.cc) };
  } catch (error) {
    const e = (error ?? {}) as SmtpError;
    return {
      ok: false,
      reason: smtpFailureReason(error),
      detail: oneLine(e.response || e.message || "unknown error"),
    };
  } finally {
    transport.close();
  }
}
