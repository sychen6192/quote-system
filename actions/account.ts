"use server";

import { cookies, headers } from "next/headers";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import { forgetAccounts, type AccountUser } from "@/lib/auth/accounts";
import { forwardedHttps } from "@/lib/auth/http";
import { signInUser } from "@/lib/auth/sign-in";
import { toFieldErrors } from "@/lib/schemas/quote";
import { passwordChangeSchema, userNameSchema } from "@/lib/schemas/user";
import { hashPassword, verifyPassword } from "@/lib/server/password";
import { createRateLimiter } from "@/lib/server/rate-limit";
import { isNameTaken } from "@/services/users";
import {
  authorize,
  forbidden,
  internalError,
  rateLimited,
  validationError,
  type ActionFailure,
  type ActionResult,
} from "./types";

/** What people change about their own account; there is none to change without accounts. */
async function ownAccount(): Promise<{ user: AccountUser; denied: null } | { user: null; denied: ActionFailure }> {
  const { viewer, denied } = await authorize();
  if (denied) return { user: null, denied };
  return viewer.user ? { user: viewer.user, denied: null } : { user: null, denied: forbidden() };
}

/** Ends every session of the user and starts a new one here. */
async function restartSession(id: number, changes: Partial<typeof users.$inferInsert> = {}): Promise<void> {
  const [row] = await db
    .update(users)
    .set({ ...changes, sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date() })
    .where(eq(users.id, id))
    .returning({ id: users.id, sessionVersion: users.sessionVersion });
  forgetAccounts();
  if (row) await signInUser(await cookies(), row, forwardedHttps(await headers()));
}

export async function updateProfile(input: unknown): Promise<ActionResult> {
  const { user, denied } = await ownAccount();
  if (denied) return denied;
  const parsed = z.object({ name: userNameSchema }, { error: "invalidValue" }).safeParse(input);
  if (!parsed.success) return validationError(toFieldErrors(parsed.error));
  const { name } = parsed.data;
  try {
    if (await isNameTaken(db, name, user.id)) return validationError({ name: ["nameTaken"] });
    await db.update(users).set({ name, updatedAt: new Date() }).where(eq(users.id, user.id));
    forgetAccounts();
    return { success: true };
  } catch (error) {
    console.error("updateProfile failed:", error);
    return internalError("updateProfile failed");
  }
}

// Someone at an unlocked computer must not be able to guess the password here.
const passwordChecks = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 });

/** Changes the password and signs every other device out. */
export async function changePassword(input: unknown): Promise<ActionResult> {
  const { user, denied } = await ownAccount();
  if (denied) return denied;
  const parsed = passwordChangeSchema.safeParse(input);
  if (!parsed.success) return validationError(toFieldErrors(parsed.error));
  const key = String(user.id);
  const limit = passwordChecks.check(key);
  if (!limit.ok) return rateLimited(limit.retryAfterMs);
  try {
    const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id));
    if (!(await verifyPassword(parsed.data.current, row?.passwordHash))) {
      return validationError({ current: ["wrongPassword"] });
    }
    passwordChecks.reset(key);
    await restartSession(user.id, {
      passwordHash: await hashPassword(parsed.data.next),
      linkTokenHash: null,
      linkExpiresAt: null,
    });
    return { success: true };
  } catch (error) {
    console.error("changePassword failed:", error);
    return internalError("changePassword failed");
  }
}

export async function signOutOtherDevices(): Promise<ActionResult> {
  const { user, denied } = await ownAccount();
  if (denied) return denied;
  try {
    await restartSession(user.id);
    return { success: true };
  } catch (error) {
    console.error("signOutOtherDevices failed:", error);
    return internalError("signOutOtherDevices failed");
  }
}
