// Building blocks shared by every email. Nothing remote: email clients block
// or proxy external images and cannot resolve relative URLs, so the brand is
// a coloured wordmark rather than the logo. Tables and inline styles only (no
// <style> support in several clients, and Outlook ignores padding anywhere
// but on a cell); colours are fixed and reach 4.5:1 on white. Pure.
import { documentAccent, DOCUMENT_INK, type DocumentAccent } from "@/components/quote-document/accent";
import type { AppLocale } from "@/i18n/locales";
import { css, html, lines, SafeHtml, type EmailStyle, type HtmlChild } from "./html";

const FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
const MUTED = "#475569";
const SUBTLE = "#64748B";
const RULE = "#E2E8F0";
const PALE = "#F8FAFC";

const TEXT: EmailStyle = { margin: "0 0 14px", fontSize: "15px", lineHeight: "24px", color: DOCUMENT_INK };
const SMALL: EmailStyle = { margin: 0, fontSize: "13px", lineHeight: "20px", color: MUTED };

export type EmailRow = { label: string; value: string };

export type EmailCompany = {
  /** in the email's language */
  name: string;
  altName: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
};

const TABLE = new SafeHtml('role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"');

export function paragraph(children: HtmlChild, style: EmailStyle = {}): SafeHtml {
  return html`<p style="${css(TEXT, style)}">${children}</p>`;
}

export function smallText(children: HtmlChild, style: EmailStyle = {}): SafeHtml {
  return html`<p style="${css(SMALL, style)}">${children}</p>`;
}

/** One full-width row of the card. */
export function section(children: HtmlChild, style: EmailStyle = {}): SafeHtml {
  return html`<tr><td style="${css({ padding: "16px 32px 0" }, style)}">${children}</td></tr>`;
}

/** The sender's own words, set apart from the standard text. */
export function note(text: string, accent: DocumentAccent): SafeHtml {
  return html`<table ${TABLE} style="margin:4px 0 18px"><tr><td style="${css({
    padding: "12px 16px",
    backgroundColor: PALE,
    borderLeft: `3px solid ${accent.color}`,
    borderRadius: "4px",
    fontSize: "15px",
    lineHeight: "24px",
    color: DOCUMENT_INK,
  })}">${lines(text)}</td></tr></table>`;
}

/** Label/value pairs, the values right-aligned when `end` is set. */
export function rows(items: readonly EmailRow[], { end = false }: { end?: boolean } = {}): SafeHtml {
  return html`<table ${TABLE}>${items.map(
    (row) => html`<tr>
<td width="40%" valign="top" style="${css({ padding: "0 8px 6px 0", fontSize: "13px", lineHeight: "20px", color: SUBTLE })}">${row.label}</td>
<td valign="top"${end ? new SafeHtml(' align="right"') : null} style="${css({
      padding: "0 0 6px",
      fontSize: end ? "14px" : "13px",
      lineHeight: "20px",
      fontWeight: 600,
      color: DOCUMENT_INK,
      textAlign: end ? "right" : "left",
    })}">${row.value}</td>
</tr>`
  )}</table>`;
}

/** The bordered box: a heading, facts and one figure that matters. */
export function summaryBox(
  { title, items, total }: { title: string; items: readonly EmailRow[]; total: EmailRow },
  accent: DocumentAccent
): SafeHtml {
  return html`<table ${TABLE} style="border:1px solid ${RULE};border-radius:10px"><tr><td style="padding:16px 18px">
<p style="${css({ margin: "0 0 10px", fontSize: "12px", lineHeight: "16px", fontWeight: 700, letterSpacing: "0.06em", color: accent.text })}">${title}</p>
${rows(items, { end: true })}
<table ${TABLE} style="border-top:1px solid ${RULE};margin-top:4px"><tr>
<td width="40%" valign="middle" style="${css({ padding: "10px 8px 0 0", fontSize: "13px", lineHeight: "20px", fontWeight: 600, color: DOCUMENT_INK })}">${total.label}</td>
<td valign="middle" align="right" style="${css({ padding: "10px 0 0", fontSize: "22px", lineHeight: "28px", fontWeight: 700, textAlign: "right", color: accent.text })}">${total.value}</td>
</tr></table>
</td></tr></table>`;
}

/** A link that looks like a button; `href` must already be an absolute http(s) URL. */
export function button(label: string, href: string, accent: DocumentAccent): SafeHtml {
  return html`<table role="presentation" border="0" cellpadding="0" cellspacing="0" style="margin:18px 0 0"><tr><td align="center" bgcolor="${accent.color}" style="border-radius:8px;background-color:${accent.color}"><a href="${href}" target="_blank" rel="noopener" style="${css({
    display: "inline-block",
    padding: "12px 24px",
    fontSize: "15px",
    lineHeight: "20px",
    fontWeight: 600,
    color: accent.onColor,
    textDecoration: "none",
  })}">${label}</a></td></tr></table>`;
}

export type EmailPage = {
  lang: AppLocale;
  /** the subject */
  title: string;
  /** the inbox preview line */
  preview: string;
  brandColor: string;
  company: EmailCompany;
  body: HtmlChild;
  /** closing lines above the signature */
  closing?: string | null;
  signOff: string;
  footerText?: string | null;
};

/** Invisible filler after the preview, so clients do not append the body text to it. */
const PREVIEW_PADDING = new SafeHtml("&#847;&zwnj;&nbsp;".repeat(90));

function contactLine(company: EmailCompany): string {
  return [company.phone, company.email, company.website].filter(Boolean).join("  ·  ");
}

export function emailPage(page: EmailPage): string {
  const { company } = page;
  const accent = documentAccent(page.brandColor);
  const contact = contactLine(company);
  return html`<!DOCTYPE html>
<html lang="${page.lang}" dir="ltr">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${page.title}</title>
</head>
<body style="${css({ margin: 0, padding: 0, backgroundColor: "#F1F5F9", fontFamily: FONT })}">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;line-height:1px">${page.preview}${PREVIEW_PADDING}</div>
<table ${TABLE} style="background-color:#F1F5F9;font-family:${FONT}"><tr><td align="center" style="padding:24px 12px">
<table ${TABLE} align="center" style="${css({
    maxWidth: "600px",
    margin: "0 auto",
    backgroundColor: "#FFFFFF",
    border: `1px solid ${RULE}`,
    borderTop: `4px solid ${accent.color}`,
    borderRadius: "12px",
  })}">
${section(
    [
      paragraph(company.name, { margin: 0, fontSize: "20px", lineHeight: "28px", fontWeight: 700, color: accent.text }),
      company.altName ? smallText(company.altName, { color: SUBTLE }) : null,
    ],
    { padding: "28px 32px 8px" }
  )}
${page.body}
${section(
    [
      page.closing ? paragraph(page.closing) : null,
      paragraph(page.signOff, { margin: 0 }),
      paragraph(company.name, { margin: "2px 0 0", fontWeight: 700 }),
      contact ? smallText(contact, { margin: "2px 0 0" }) : null,
      company.address ? smallText(company.address) : null,
    ],
    { padding: "22px 32px 28px" }
  )}
${
    page.footerText
      ? section(smallText(lines(page.footerText), { fontSize: "12px", lineHeight: "18px", color: SUBTLE }), {
          padding: "14px 32px 18px",
          backgroundColor: PALE,
          borderTop: `1px solid ${RULE}`,
          borderRadius: "0 0 12px 12px",
        })
      : null
  }
</table>
</td></tr></table>
</body>
</html>`.value;
}

/** Blocks of plain text separated by one blank line; empty ones are left out. */
export function plainText(blocks: readonly (string | readonly (string | null | undefined)[] | null | undefined)[]): string {
  return (
    blocks
      .map((block) => (Array.isArray(block) ? block.filter(Boolean).join("\n") : ((block as string | null) ?? "")))
      .map((block) => block.replace(/\r\n?/g, "\n").trim())
      .filter(Boolean)
      .join("\n\n") + "\n"
  );
}

/** The signature of the plain-text part, mirroring emailPage's. */
export function plainSignature(company: EmailCompany, signOff: string): (string | null)[] {
  return [signOff, company.name, contactLine(company) || null, company.address];
}
