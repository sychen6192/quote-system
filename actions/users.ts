"use server";

import { cookies, headers } from "next/headers";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { passwordLinkEmail } from "@/components/emails/password-link-email";
import { db } from "@/db";
import { quoteEvents, users } from "@/db/schema";
import { DEFAULT_LOCALE, LOCALES, type AppLocale } from "@/i18n/locales";
import { forgetAccounts, type AccountUser } from "@/lib/auth/accounts";
import { forwardedHttps } from "@/lib/auth/http";
import { browserOrigin } from "@/lib/auth/origin";
import { joinPath } from "@/lib/auth/paths";
import { authSecretSet } from "@/lib/auth/session";
import { signInUser } from "@/lib/auth/sign-in";
import { sendMail } from "@/lib/email/send";
import type { MailFailureReason } from "@/lib/email/types";
import { MAX_DB_ID, toFieldErrors } from "@/lib/schemas/quote";
import { firstAccountSchema, newUserSchema, userPatchSchema } from "@/lib/schemas/user";
import { hashPassword } from "@/lib/server/password";
import { getSettings } from "@/services/settings";
import { INVITE_TTL_MS, RESET_TTL_MS, isNameTaken, lockActiveAdmins, newLinkToken } from "@/services/users";
import {
  authorizeAdmin,
  forbidden,
  internalError,
  notFound,
  pgConstraintName,
  validationError,
  type ActionFailure,
} from "./types";

export type UserResult =
  | { success: true }
  | ActionFailure
  /** Administrators cannot lock themselves out: someone always has to be left who can manage users. */
  | { success: false; code: "SELF"; message: string };

export type PasswordLink = {
  /** the last part of /join/<token>: only ever returned here, the database keeps a hash */
  token: string;
  expiresAt: string;
  /** whether it was also sent by email ("off": email is not set up) */
  mail: "sent" | "off" | MailFailureReason;
};

export type PasswordLinkResult = { success: true; link: PasswordLink } | ActionFailure;

const idSchema = z.number().int().positive().max(MAX_DB_ID);
const localeSchema = z.enum(LOCALES).catch(DEFAULT_LOCALE);

function saveFailure(error: unknown, label: string): ActionFailure {
  if (pgConstraintName(error) === "users_email_unique") return validationError({ email: ["emailTaken"] });
  console.error(`${label} failed:`, error);
  return internalError(`${label} failed`);
}

/**
 * Turns user accounts on: creates the first one, an administrator, and signs
 * this browser in with it. From here on everybody else has to sign in with an
 * account of their own.
 */
export async function createFirstAccount(input: unknown): Promise<UserResult> {
  const { viewer, denied } = await authorizeAdmin();
  if (denied) return denied;
  if (viewer.user) return forbidden();
  if (!authSecretSet()) return validationError({ password: ["needsAuthSecret"] });

  const parsed = firstAccountSchema.safeParse(input);
  if (!parsed.success) return validationError(toFieldErrors(parsed.error));
  const { name, email, password } = parsed.data;

  try {
    const [passwordHash, requestHeaders] = await Promise.all([hashPassword(password), headers()]);
    const user = await db.transaction(async (tx) => {
      // Two people doing this at once must not both become the first.
      await tx.execute(sql`lock table ${users} in share row exclusive mode`);
      const [existing] = await tx.select({ id: users.id }).from(users).limit(1);
      if (existing) return null;
      const [created] = await tx
        .insert(users)
        .values({
          name,
          email,
          passwordHash,
          role: "admin",
          appOrigin: browserOrigin(requestHeaders),
          lastSignInAt: new Date(),
        })
        .returning({ id: users.id, sessionVersion: users.sessionVersion });
      return created;
    });
    if (!user) return forbidden();
    forgetAccounts(true);
    await signInUser(await cookies(), user, forwardedHttps(requestHeaders));
    return { success: true };
  } catch (error) {
    return saveFailure(error, "createFirstAccount");
  }
}

/** Runs a change while no other administrator can be removed, and only if the caller still is one. */
async function asAdministrator<T>(
  admin: AccountUser,
  run: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>
): Promise<T | ActionFailure> {
  const result = await db.transaction(async (tx) =>
    (await lockActiveAdmins(tx)).includes(admin.id) ? run(tx) : forbidden()
  );
  forgetAccounts();
  return result;
}

async function deliverLink(
  to: string,
  kind: "invite" | "reset",
  { token, columns }: ReturnType<typeof newLinkToken>,
  admin: AccountUser,
  /** where the administrator has the app open */
  origin: string | null,
  lang: AppLocale
): Promise<PasswordLinkResult> {
  const link = { token, expiresAt: columns.linkExpiresAt.toISOString() };
  const settings = await getSettings();
  if (!settings.mail.enabled || !origin) return { success: true, link: { ...link, mail: "off" } };
  const sent = await sendMail(settings.mail, {
    to: [to],
    replyTo: admin.email,
    ...passwordLinkEmail({
      kind,
      link: `${origin}${joinPath(lang, token)}`,
      inviter: admin.name,
      lang,
      settings,
    }),
  });
  if (!sent.ok) console.error(`Password link not sent (${sent.reason}): ${sent.detail}`);
  return { success: true, link: { ...link, mail: sent.ok ? "sent" : sent.reason } };
}

/** Adds a user, who chooses a password through the link this returns. */
export async function addUser(input: unknown): Promise<PasswordLinkResult> {
  const { viewer, denied } = await authorizeAdmin();
  if (denied) return denied;
  const admin = viewer.user;
  if (!admin) return forbidden();

  const parsed = newUserSchema.extend({ locale: localeSchema }).safeParse(input);
  if (!parsed.success) return validationError(toFieldErrors(parsed.error));
  const { locale, ...user } = parsed.data;

  try {
    const link = newLinkToken(INVITE_TTL_MS);
    const origin = browserOrigin(await headers());
    const failure = await asAdministrator(admin, async (tx) => {
      if (await isNameTaken(tx, user.name)) return validationError({ name: ["nameTaken"] });
      // Until they sign in themselves, their address for the app is the one the administrator uses.
      await tx.insert(users).values({ ...user, ...link.columns, appOrigin: origin });
      return null;
    });
    return failure ?? (await deliverLink(user.email, "invite", link, admin, origin, locale));
  } catch (error) {
    return saveFailure(error, "addUser");
  }
}

/** A new link for someone who lost theirs or forgot their password. Their old password works until it is used. */
export async function createPasswordLink(input: unknown): Promise<PasswordLinkResult> {
  const { viewer, denied } = await authorizeAdmin();
  if (denied) return denied;
  const admin = viewer.user;
  if (!admin) return forbidden();

  const parsed = z.object({ id: idSchema, locale: localeSchema }).safeParse(input);
  if (!parsed.success) return notFound("User");
  const { id, locale } = parsed.data;

  try {
    const [user] = await db
      .select({ email: users.email, active: users.active, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, id));
    if (!user?.active) return notFound("User");
    const kind = user.passwordHash ? "reset" : "invite";
    const link = newLinkToken(kind === "reset" ? RESET_TTL_MS : INVITE_TTL_MS);
    const failure = await asAdministrator(admin, async (tx) => {
      await tx.update(users).set({ ...link.columns, updatedAt: new Date() }).where(eq(users.id, id));
      return null;
    });
    return failure ?? (await deliverLink(user.email, kind, link, admin, browserOrigin(await headers()), locale));
  } catch (error) {
    return saveFailure(error, "createPasswordLink");
  }
}

/** linkCancelled: a link still waiting to be opened went to the address that was changed. */
export type UpdateUserResult = { success: true; linkCancelled: boolean } | Exclude<UserResult, { success: true }>;

/** Changes a user's name, email, role or whether they may sign in. */
export async function updateUser(input: unknown): Promise<UpdateUserResult> {
  const { viewer, denied } = await authorizeAdmin();
  if (denied) return denied;
  const admin = viewer.user;
  if (!admin) return forbidden();

  const parsed = userPatchSchema.extend({ id: idSchema }).safeParse(input);
  if (!parsed.success) return validationError(toFieldErrors(parsed.error));
  const { id, ...patch } = parsed.data;
  if (id === admin.id && (patch.role === "member" || patch.active === false)) {
    return { success: false, code: "SELF", message: "Administrators cannot remove their own access" };
  }

  try {
    return await asAdministrator<UpdateUserResult>(admin, async (tx) => {
      const [before] = await tx
        .select({ name: users.name, email: users.email, linkExpiresAt: users.linkExpiresAt })
        .from(users)
        .where(eq(users.id, id))
        .for("update");
      if (!before) return notFound("User");
      if (patch.name !== undefined && patch.name !== before.name && (await isNameTaken(tx, patch.name, id))) {
        return validationError({ name: ["nameTaken"] });
      }
      // Whoever reads the old address, perhaps a mistyped one, must not get in with the link sent there.
      const moved = patch.email !== undefined && patch.email !== before.email;
      await tx
        .update(users)
        .set({
          ...patch,
          // Sessions and links from before must not work again if access is given back.
          ...(patch.active === false ? { sessionVersion: sql`${users.sessionVersion} + 1` } : {}),
          ...(patch.active === false || moved ? { linkTokenHash: null, linkExpiresAt: null } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, id));
      return { success: true, linkCancelled: moved && before.linkExpiresAt !== null && before.linkExpiresAt > new Date() };
    });
  } catch (error) {
    return saveFailure(error, "updateUser");
  }
}

/** Removes an account. What the person did stays in the activity log, under the name they had last. */
export async function deleteUser(input: unknown): Promise<UserResult> {
  const { viewer, denied } = await authorizeAdmin();
  if (denied) return denied;
  const admin = viewer.user;
  if (!admin) return forbidden();

  const id = idSchema.safeParse(input);
  if (!id.success) return notFound("User");
  if (id.data === admin.id) {
    return { success: false, code: "SELF", message: "Administrators cannot remove their own access" };
  }

  try {
    return await asAdministrator<UserResult>(admin, async (tx) => {
      const [user] = await tx.select({ name: users.name }).from(users).where(eq(users.id, id.data)).for("update");
      if (!user) return notFound("User");
      await tx.update(quoteEvents).set({ actorName: user.name }).where(eq(quoteEvents.userId, id.data));
      await tx.delete(users).where(eq(users.id, id.data));
      return { success: true };
    });
  } catch (error) {
    return saveFailure(error, "deleteUser");
  }
}
