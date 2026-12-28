// "Forgot password?" on the sign-in page: a link for a new one, by email.
import "server-only";
import { passwordLinkEmail } from "@/components/emails/password-link-email";
import type { AppLocale } from "@/i18n/locales";
import { authMode } from "@/lib/auth/accounts";
import { joinPath } from "@/lib/auth/paths";
import { authSecretSet } from "@/lib/auth/session";
import { sendMail } from "@/lib/email/send";
import { resetToken } from "@/lib/server/reset-token";
import { getSettings } from "@/services/settings";
import { FORGOT_TTL_MS, findUserForReset } from "@/services/users";

/** Takes accounts and a way to send email; without them the way back in is an administrator. */
export async function canResetByEmail(): Promise<boolean> {
  if (!authSecretSet() || (await authMode()) !== "accounts") return false;
  return (await getSettings()).mail.enabled;
}

/**
 * Sends the link if there is such a user, and says nothing either way: do not
 * let the visitor wait for it, how long it takes would tell.
 */
export async function sendResetLink(email: string, askedFrom: string | null, lang: AppLocale): Promise<void> {
  try {
    const [settings, user] = await Promise.all([getSettings(), findUserForReset(email)]);
    if (!user || !settings.mail.enabled) return;
    // Anyone can ask, and claim any address for the app: the link only leads to
    // one that this user has signed in at (or was invited from), or that Settings names.
    const known = [user.appOrigin, settings.quote.publicUrl].filter((origin) => origin !== null && origin !== "");
    const origin = known.find((address) => address === askedFrom) ?? known[0];
    if (!origin) {
      console.warn("sendResetLink: the user has never signed in and there is no public address, so no link was sent");
      return;
    }
    const token = resetToken(user, new Date(Date.now() + FORGOT_TTL_MS));
    const sent = await sendMail(settings.mail, {
      to: [user.email],
      ...passwordLinkEmail({ kind: "forgot", link: `${origin}${joinPath(lang, token)}`, lang, settings }),
    });
    if (!sent.ok) console.error(`Password link not sent (${sent.reason}): ${sent.detail}`);
  } catch (error) {
    console.error("sendResetLink failed:", error);
  }
}
