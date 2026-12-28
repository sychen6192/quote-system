import { documentAccent } from "@/components/quote-document/accent";
import { fillLabel } from "@/components/quote-document/label-keys";
import type { AppLocale } from "@/i18n/locales";
import { button, emailPage, paragraph, plainSignature, plainText, section, smallText } from "@/lib/email/layout";
import type { EffectiveSettings } from "@/lib/settings/types";
import { emailCompany } from "./company";
import { quoteEmailLabels, singleLine } from "./labels";

/** Brings a one-time link for choosing a password: to a new user, or to one who forgot theirs. */
export function passwordLinkEmail({
  kind,
  link,
  inviter,
  lang,
  settings,
}: {
  kind: "invite" | "reset";
  link: string;
  inviter: string;
  lang: AppLocale;
  settings: Pick<EffectiveSettings, "company" | "appearance" | "quote">;
}): { subject: string; html: string; text: string } {
  const labels = quoteEmailLabels(lang);
  const { brandColor } = settings.appearance;
  const { footerText } = settings.quote;
  const sender = emailCompany(settings.company, lang);
  const subject = singleLine(fillLabel(labels[`${kind}Subject`], { company: sender.name }));
  const body = fillLabel(labels[`${kind}Body`], { inviter });
  const expiry = labels[`${kind}Expiry`];
  return {
    subject,
    html: emailPage({
      lang,
      title: subject,
      preview: body,
      brandColor,
      company: sender,
      body: section([
        paragraph(body),
        button(labels.choosePassword, link, documentAccent(brandColor)),
        smallText(expiry, { margin: "14px 0 0" }),
      ]),
      signOff: labels.signOff,
      footerText,
    }),
    text: plainText([
      body,
      fillLabel(labels.textRow, { label: labels.choosePassword, value: link }),
      expiry,
      plainSignature(sender, labels.signOff),
      footerText,
    ]),
  };
}
