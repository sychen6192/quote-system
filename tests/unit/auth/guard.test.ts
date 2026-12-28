const cookieStore = { get: jest.fn() };
jest.mock("@/db", () => jest.requireActual("../../helpers/accounts-db").accountsDbMock());
jest.mock("next/headers", () => ({
  cookies: jest.fn(async () => cookieStore),
}));

import { forgetAccounts } from "@/lib/auth/accounts";
import {
  assertAdmin,
  assertAuthenticated,
  getSignedIn,
  isAuthenticated,
  isForbiddenError,
  isUnauthenticatedError,
} from "@/lib/auth/guard";
import { createSessionToken, createUserSessionToken } from "@/lib/auth/session";
import { accountRows } from "../../helpers/accounts-db";
import { SHARED_VIEWER } from "../../helpers/guard";

const ORIGINAL = { ...process.env };

beforeEach(() => {
  process.env.AUTH_SECRET = "0123456789abcdef0123456789abcdef";
  delete process.env.APP_PASSWORD;
  cookieStore.get.mockReset();
  accountRows.list = [];
  accountRows.error = null;
  forgetAccounts();
});
afterAll(() => {
  process.env = ORIGINAL;
});

describe("assertAuthenticated", () => {
  it("passes without looking at cookies when auth is disabled", async () => {
    await expect(assertAuthenticated()).resolves.toEqual(SHARED_VIEWER);
    expect(await isAuthenticated()).toBe(true);
    expect(cookieStore.get).not.toHaveBeenCalled();
  });

  it("throws UNAUTHENTICATED without a session cookie", async () => {
    process.env.APP_PASSWORD = "s3cret";
    cookieStore.get.mockReturnValue(undefined);
    const err = await assertAuthenticated().catch((e: unknown) => e);
    expect(isUnauthenticatedError(err)).toBe(true);
    expect(await isAuthenticated()).toBe(false);
    expect(cookieStore.get).toHaveBeenCalledWith("qs_session");
  });

  it("throws for a forged cookie", async () => {
    process.env.APP_PASSWORD = "s3cret";
    cookieStore.get.mockReturnValue({ value: "v1.9999999999.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" });
    await expect(assertAuthenticated()).rejects.toThrow("UNAUTHENTICATED");
  });

  it("passes with a valid session cookie", async () => {
    process.env.APP_PASSWORD = "s3cret";
    cookieStore.get.mockReturnValue({ value: await createSessionToken() });
    await expect(assertAuthenticated()).resolves.toEqual(SHARED_VIEWER);
  });
});

describe("getSignedIn", () => {
  it("is nobody while nobody has to sign in: that says nothing about who is asking", async () => {
    await expect(getSignedIn()).resolves.toBeNull();
    expect(cookieStore.get).not.toHaveBeenCalled();
  });

  it("is whoever has a session", async () => {
    process.env.APP_PASSWORD = "s3cret";
    cookieStore.get.mockReturnValue(undefined);
    await expect(getSignedIn()).resolves.toBeNull();
    cookieStore.get.mockReturnValue({ value: await createSessionToken() });
    await expect(getSignedIn()).resolves.toEqual(SHARED_VIEWER);
  });
});

describe("with user accounts", () => {
  const row = {
    id: 7,
    name: "Alice",
    email: "alice@acme.test",
    role: "admin",
    active: true,
    sessionVersion: 3,
  };
  const signIn = async (version = 3) =>
    cookieStore.get.mockReturnValue({ value: await createUserSessionToken({ userId: 7, version }) });

  beforeEach(() => {
    process.env.APP_PASSWORD = "s3cret";
    accountRows.list = [row];
  });

  it("knows who is asking", async () => {
    await signIn();
    await expect(assertAuthenticated()).resolves.toEqual({
      user: { id: 7, name: "Alice", email: "alice@acme.test", role: "admin" },
      isAdmin: true,
    });
    await expect(assertAdmin()).resolves.toMatchObject({ isAdmin: true });
  });

  it("no longer accepts the shared password's session", async () => {
    cookieStore.get.mockReturnValue({ value: await createSessionToken() });
    await expect(assertAuthenticated()).rejects.toThrow("UNAUTHENTICATED");
  });

  it("asks for a sign-in even without APP_PASSWORD", async () => {
    delete process.env.APP_PASSWORD;
    cookieStore.get.mockReturnValue(undefined);
    await expect(assertAuthenticated()).rejects.toThrow("UNAUTHENTICATED");
  });

  it("refuses a session from before the last sign-out everywhere", async () => {
    await signIn(2);
    await expect(assertAuthenticated()).rejects.toThrow("UNAUTHENTICATED");
  });

  it("refuses a deactivated user", async () => {
    accountRows.list = [{ ...row, active: false }];
    await signIn();
    await expect(assertAuthenticated()).rejects.toThrow("UNAUTHENTICATED");
  });

  it("keeps members out of what is for administrators", async () => {
    accountRows.list = [{ ...row, role: "member" }];
    await signIn();
    await expect(assertAuthenticated()).resolves.toMatchObject({ isAdmin: false });
    const err = await assertAdmin().catch((e: unknown) => e);
    expect(isForbiddenError(err)).toBe(true);
    expect(isUnauthenticatedError(err)).toBe(false);
  });
});

describe("while the database is away", () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it("goes by the last answer", async () => {
    accountRows.list = [];
    expect(await isAuthenticated()).toBe(true);
    forgetAccounts();
    accountRows.error = new Error("ECONNREFUSED");
    expect(await isAuthenticated()).toBe(true);
  });

  it("lets nobody in, sign-in off or not, when there never was one", async () => {
    delete (globalThis as Record<symbol, unknown>)[Symbol.for("quote-system.accounts")];
    accountRows.error = new Error("ECONNREFUSED");
    cookieStore.get.mockReturnValue(undefined);
    expect(await isAuthenticated()).toBe(false);
  });
});

describe("isUnauthenticatedError", () => {
  it("recognises only the guard's error", () => {
    expect(isUnauthenticatedError(new Error("UNAUTHENTICATED"))).toBe(true);
    expect(isUnauthenticatedError(new Error("nope"))).toBe(false);
    expect(isUnauthenticatedError("UNAUTHENTICATED")).toBe(false);
    expect(isUnauthenticatedError(null)).toBe(false);
  });
});
