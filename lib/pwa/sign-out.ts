// Sign-out on a shared device (PWA_LOGOUT_EVENT): besides the service
// worker's caches, the only private data the app keeps in the browser is the
// quote editor's autosave (customer details, prices). Pure, so it is
// testable with in-memory storages.

import { pruneDrafts, type DraftStorage } from "@/lib/form-drafts";
import { isLoginPath } from "./platform";

/** sessionStorage: this tab started a sign-out; the login page finishes it. */
export const SIGN_OUT_PENDING_KEY = "qs:signing-out";

type SessionStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * On PWA_LOGOUT_EVENT, before the browser leaves the page: deletes every
 * draft; other keys (theme, …) stay. With unsaved changes the browser asks
 * first (`asksFirst`), and whoever stays keeps them all: then it is up to the
 * login page.
 */
export function beginSignOut(local: DraftStorage | null, session: SessionStore | null, asksFirst: boolean): void {
  let isNoted = false;
  try {
    session?.setItem(SIGN_OUT_PENDING_KEY, "1");
    isNoted = session !== null;
  } catch {
    // Storage blocked: the login page will not know.
  }
  if (!asksFirst || !isNoted) pruneDrafts(local);
}

/**
 * On every route change. The login page that this tab's sign-out lands on
 * deletes the drafts, also what an open editor wrote as it was left. Anywhere
 * else the sign-out did not happen. A login page that knows the way back
 * (`?next=`) is there because the session expired, and keeps them.
 */
export function settleSignOut(
  { pathname, search }: Pick<Location, "pathname" | "search">,
  local: DraftStorage | null,
  session: SessionStore | null
): void {
  let pending = false;
  try {
    pending = session?.getItem(SIGN_OUT_PENDING_KEY) === "1";
    if (pending) session?.removeItem(SIGN_OUT_PENDING_KEY);
  } catch {
    return;
  }
  if (pending && isLoginPath(pathname) && !new URLSearchParams(search).has("next")) pruneDrafts(local);
}
