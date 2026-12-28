// Result contract shared by the server actions. `message` is a developer-
// facing English summary for logs; the UI picks its text from `code` (and
// from the Validation-namespace keys in `fieldErrors`). Raw DB / Resend
// error text never goes into a result.
import type { Viewer } from "@/lib/auth/accounts";
import { assertAdmin, assertAuthenticated, isForbiddenError, isUnauthenticatedError } from "@/lib/auth/guard";

export type ActionFailure =
  | {
      success: false;
      code: "VALIDATION";
      /** dotted paths ("items.0.quantity") → Validation message keys */
      fieldErrors: Record<string, string[] | undefined>;
    }
  | { success: false; code: "NOT_FOUND"; message: string }
  /** The record changed since the caller loaded it: see {@link ConflictFailure}. */
  | { success: false; code: "CONFLICT"; message: string }
  /**
   * An earlier save of this new quote went through, but says something else:
   * which of the two is meant? `version` is the one that save left behind.
   */
  | { success: false; code: "SAVED_BEFORE"; message: string; id: number; quotationNumber: string; version: number }
  /** An accepted quote is neither edited nor deleted: its status has to change first. */
  | { success: false; code: "LOCKED"; message: string }
  /** The customer accepted online. A new status voids that, so it takes a confirmation. */
  | { success: false; code: "SIGNED"; message: string; signer: string }
  | { success: false; code: "INTERNAL"; message: string }
  | { success: false; code: "UNAUTHORIZED"; message: string }
  /** Signed in, but only administrators may do this. */
  | { success: false; code: "FORBIDDEN"; message: string }
  | {
      success: false;
      code: "RATE_LIMITED";
      message: string;
      retryAfterMs: number;
    };

export type ActionResult = { success: true; id?: number } | ActionFailure;

export type ActionErrorCode = ActionFailure["code"];

/**
 * The version of a quote an editor was loaded with: the quote's `updatedAt`
 * exactly as the page read it (a Date, its ISO string or epoch ms), or null
 * for a quote never edited since it was created. Anything else is rejected
 * as VALIDATION `fieldErrors.expectedUpdatedAt`.
 */
export type QuoteVersion = Date | string | number | null;

/**
 * Edit-conflict contract of `updateQuote(id, data, expectedUpdatedAt?)`:
 *
 * - Pass the {@link QuoteVersion} the editor was loaded with as the third
 *   argument. If the quote was saved (or its status changed) since, by
 *   another tab, device or person, nothing is written and the result is this
 *   failure.
 * - Offer the user two ways out:
 *   - "Reload latest": load the quote again (their unsaved input is lost
 *     unless kept elsewhere, e.g. the local draft), then edit and save with
 *     the new `updatedAt`.
 *   - "Save anyway": call `updateQuote(id, data)` again without the third
 *     argument. That skips the check and overwrites the other change.
 * - Leaving the version out always skips the check (older clients, scripts).
 *
 * `message` is for logs only; pick the UI text from `code`. Type-only for
 * client components: this module imports server code, so narrow with
 * `result.code === "CONFLICT"` instead of importing a runtime helper.
 */
export type ConflictFailure = Extract<ActionFailure, { code: "CONFLICT" }>;

export const unauthorized = (): ActionFailure => ({
  success: false,
  code: "UNAUTHORIZED",
  message: "Sign in required",
});

export const rateLimited = (retryAfterMs: number): ActionFailure => ({
  success: false,
  code: "RATE_LIMITED",
  message: "Too many requests",
  retryAfterMs,
});

export const notFound = (what: string): ActionFailure => ({
  success: false,
  code: "NOT_FOUND",
  message: `${what} was not found`,
});

/** See {@link ConflictFailure}. */
export const conflict = (message: string): ConflictFailure => ({
  success: false,
  code: "CONFLICT",
  message,
});

export const locked = (quoteId: number): ActionFailure => ({
  success: false,
  code: "LOCKED",
  message: `Quote ${quoteId} is accepted`,
});

export const internalError = (message: string): ActionFailure => ({
  success: false,
  code: "INTERNAL",
  message,
});

export const validationError = (
  fieldErrors: Record<string, string[] | undefined>
): ActionFailure => ({ success: false, code: "VALIDATION", fieldErrors });

export const forbidden = (): ActionFailure => ({
  success: false,
  code: "FORBIDDEN",
  message: "Administrators only",
});

type Authorized = { viewer: Viewer; denied: null } | { viewer: null; denied: ActionFailure };

async function authorizeWith(check: () => Promise<Viewer>): Promise<Authorized> {
  try {
    return { viewer: await check(), denied: null };
  } catch (error) {
    if (isUnauthenticatedError(error)) return { viewer: null, denied: unauthorized() };
    if (isForbiddenError(error)) return { viewer: null, denied: forbidden() };
    // The database is away: nobody has to sign in again for that.
    console.error("Could not check who is calling:", error);
    return { viewer: null, denied: internalError("Could not check who is calling") };
  }
}

/** First line of a server action that records who called it. Return `denied` as-is. */
export const authorize = (): Promise<Authorized> => authorizeWith(assertAuthenticated);

/** The same for what only administrators may do. */
export const authorizeAdmin = (): Promise<Authorized> => authorizeWith(assertAdmin);

/**
 * First line of every other server action: null when the caller may proceed,
 * otherwise the failure to return as-is.
 */
export async function requireAuth(): Promise<ActionFailure | null> {
  return (await authorize()).denied;
}

export async function requireAdmin(): Promise<ActionFailure | null> {
  return (await authorizeAdmin()).denied;
}

/** Postgres SQLSTATE of an error, looking through drizzle's wrappers. */
export function pgErrorCode(error: unknown): string | undefined {
  for (let e: unknown = error, depth = 0; e && depth < 5; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Constraint name of a Postgres error, looking through wrappers. */
export function pgConstraintName(error: unknown): string | undefined {
  for (let e: unknown = error, depth = 0; e && depth < 5; depth++) {
    const name =
      (e as { constraint_name?: unknown }).constraint_name ??
      (e as { constraint?: unknown }).constraint;
    if (typeof name === "string") return name;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}
