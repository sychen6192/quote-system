import { cookies } from "next/headers";
import { authMode, viewerOf, type Viewer } from "./accounts";
import { SESSION_COOKIE } from "./session";

const UNAUTHENTICATED = "UNAUTHENTICATED";
const FORBIDDEN = "FORBIDDEN";

/**
 * Who the current request comes from; null when it has to sign in first.
 * With sign-in off that is always someone, without a `user`.
 */
export async function getViewer(): Promise<Viewer | null> {
  const mode = await authMode();
  if (mode === "off") return viewerOf(mode, undefined);
  return viewerOf(mode, (await cookies()).get(SESSION_COOKIE)?.value);
}

/**
 * Who is signed in on this device, for pages that are open to everybody;
 * null for the public, and always null while nobody has to sign in.
 */
export async function getSignedIn(): Promise<Viewer | null> {
  return (await authMode()) === "off" ? null : getViewer();
}

/** Whether the current request may see private data. */
export async function isAuthenticated(): Promise<boolean> {
  return (await getViewer()) !== null;
}

/**
 * Defence in depth behind proxy.ts: Server Actions and Route Handlers are
 * public POST/GET endpoints, so call this first thing in every one that
 * reads or changes private data. Throws `Error("UNAUTHENTICATED")`.
 */
export async function assertAuthenticated(): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) throw new Error(UNAUTHENTICATED);
  return viewer;
}

/** The same for what only administrators may do. Throws `Error("FORBIDDEN")` for other users. */
export async function assertAdmin(): Promise<Viewer> {
  const viewer = await assertAuthenticated();
  if (!viewer.isAdmin) throw new Error(FORBIDDEN);
  return viewer;
}

export function isUnauthenticatedError(error: unknown): boolean {
  return error instanceof Error && error.message === UNAUTHENTICATED;
}

export function isForbiddenError(error: unknown): boolean {
  return error instanceof Error && error.message === FORBIDDEN;
}
