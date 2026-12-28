// User accounts: shared by the forms and the server actions. Messages are
// keys of the "Validation" namespace.
import { z } from "zod";

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 200;
export const MAX_USER_NAME_LENGTH = 100;
export const USER_ROLE_VALUES = ["admin", "member"] as const;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

export const userNameSchema = z
  .string({ error: "required" })
  .trim()
  .min(1, "required")
  .max(MAX_USER_NAME_LENGTH, "tooLong")
  .refine((name) => !CONTROL_CHARS.test(name) && LETTER_OR_DIGIT.test(name), "invalidText");

/** Two names with the same key look the same: letter case, width, spaces and characters nobody sees. */
export function userNameKey(name: string): string {
  return name.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();
}

export const userEmailSchema = z
  .string({ error: "required" })
  .trim()
  .toLowerCase()
  .min(1, "required")
  .max(254, "tooLong")
  .pipe(z.email({ error: "invalidEmail" }));

export const newPasswordSchema = z
  .string({ error: "required" })
  .min(1, "required")
  .min(MIN_PASSWORD_LENGTH, "passwordTooShort")
  .max(MAX_PASSWORD_LENGTH, "tooLong");

export const userRoleSchema = z.enum(USER_ROLE_VALUES, { error: "invalidValue" });

export const firstAccountSchema = z.object(
  { name: userNameSchema, email: userEmailSchema, password: newPasswordSchema },
  { error: "invalidValue" }
);

export const newUserSchema = z.object(
  { name: userNameSchema, email: userEmailSchema, role: userRoleSchema },
  { error: "invalidValue" }
);

/** Only the given fields change. */
export const userPatchSchema = newUserSchema.extend({ active: z.boolean({ error: "invalidValue" }) }).partial();

export const passwordChangeSchema = z.object(
  { current: z.string({ error: "required" }).min(1, "required").max(MAX_PASSWORD_LENGTH, "tooLong"), next: newPasswordSchema },
  { error: "invalidValue" }
);
