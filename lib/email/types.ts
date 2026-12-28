// What every way of sending mail takes and returns. Client-safe (types and
// plain constants only): the UI picks its text from the failure reason.

export type MailAddress = { name: string; email: string };

export type MailAttachment = { filename: string; content: Uint8Array; contentType: string };

export type MailMessage = {
  from: MailAddress;
  to: string[];
  cc?: string[];
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  attachments?: MailAttachment[];
};

/**
 * Why a message was not sent, in terms the person who set mail up can act on:
 * - auth: the server refused the user name or password / API key
 * - connection: no answer from that host and port (or a wrong host name)
 * - tls: the encryption setting does not match, or the certificate is not trusted
 * - sender: the server does not let this account send from that address
 * - recipient: the server refused the recipient's address
 * - quota: the provider's sending limit was reached
 * - tooLarge: the message (the PDF) is bigger than the server accepts
 * - rejected: the server refused the message for another reason
 */
export const MAIL_FAILURE_REASONS = [
  "auth",
  "connection",
  "tls",
  "sender",
  "recipient",
  "quota",
  "tooLarge",
  "rejected",
] as const;
export type MailFailureReason = (typeof MAIL_FAILURE_REASONS)[number];

export type SendMailResult =
  /** `refused`: addresses under CC that the server did not take */
  | { ok: true; refused: string[] }
  | {
      ok: false;
      reason: MailFailureReason;
      /** the server's own words (one line, no credentials), for the log and the test-mail result */
      detail: string;
    };
