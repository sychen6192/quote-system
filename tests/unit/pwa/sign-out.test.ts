import { quoteDraftKey } from "@/components/quote-form/form-model";
import { SIGN_OUT_PENDING_KEY, beginSignOut, settleSignOut } from "@/lib/pwa/sign-out";

class MemoryStorage {
  map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}

const DRAFT = JSON.stringify({ version: 1, savedAt: 1, values: { companyName: "Secret Customer Ltd" } });

const NEW = `${quoteDraftKey()}#1a2b3c4d`;
const LOGIN = { pathname: "/en/login", search: "" };

function deviceWithDrafts() {
  const local = new MemoryStorage();
  // As stored by version 1.0, and by an open form.
  local.setItem(quoteDraftKey({ id: 7, updatedAt: 1_700_000_000_000 }), DRAFT);
  local.setItem(NEW, DRAFT);
  local.setItem("theme", "dark");
  return { local, session: new MemoryStorage(), drafts: () => [...local.map.keys()].filter((key) => key !== "theme").length };
}

describe("sign-out on a shared device", () => {
  it("drops the quote drafts at once and keeps other preferences", () => {
    const { local, session } = deviceWithDrafts();
    beginSignOut(local, session, false);
    expect([...local.map.keys()]).toEqual(["theme"]);
  });

  it("waits for the login page when the browser asks about unsaved changes first", () => {
    const { local, session, drafts } = deviceWithDrafts();
    beginSignOut(local, session, true);
    expect(drafts()).toBe(2);
    settleSignOut(LOGIN, local, session);
    expect([...local.map.keys()]).toEqual(["theme"]);
    expect(session.getItem(SIGN_OUT_PENDING_KEY)).toBeNull();
    // It could not know with storage blocked.
    const blocked = deviceWithDrafts();
    beginSignOut(blocked.local, null, true);
    expect(blocked.drafts()).toBe(0);
  });

  it("clears drafts the open editor writes back while leaving, once the login page shows", () => {
    const { local, session, drafts } = deviceWithDrafts();
    beginSignOut(local, session, false);
    // The editor flushes its pending change on pagehide, after the logout event.
    local.setItem(NEW, DRAFT);
    settleSignOut(LOGIN, local, session);
    expect(drafts()).toBe(0);
  });

  it("keeps drafts when the session merely expired", () => {
    const { local, session, drafts } = deviceWithDrafts();
    // No sign-out from this tab.
    settleSignOut({ pathname: "/zh-TW/login", search: "" }, local, session);
    expect(drafts()).toBe(2);
    // One that was cancelled a while ago.
    beginSignOut(local, session, true);
    settleSignOut({ pathname: "/en/login", search: "?next=%2Fen%2Fquotes%2Fnew" }, local, session);
    expect(drafts()).toBe(2);
  });

  it("forgets a sign-out that was cancelled (stayed on the page, then moved on)", () => {
    const { local, session, drafts } = deviceWithDrafts();
    beginSignOut(local, session, true);
    settleSignOut({ pathname: "/en/quotes", search: "" }, local, session);
    expect(session.getItem(SIGN_OUT_PENDING_KEY)).toBeNull();
    settleSignOut(LOGIN, local, session);
    expect(drafts()).toBe(2);
  });

  it("survives blocked storage", () => {
    const blocked = {
      get length(): number {
        throw new DOMException("denied", "SecurityError");
      },
      key: () => null,
      getItem: () => {
        throw new DOMException("denied", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("denied", "SecurityError");
      },
      removeItem: () => undefined,
    };
    expect(() => beginSignOut(blocked, blocked, true)).not.toThrow();
    expect(() => settleSignOut(LOGIN, blocked, blocked)).not.toThrow();
    expect(() => beginSignOut(null, null, false)).not.toThrow();
    expect(() => settleSignOut(LOGIN, null, null)).not.toThrow();
  });
});
