// Signing in, one-time links and user management against a real, migrated
// Postgres. Skipped unless TEST_DATABASE_URL is set.
// WARNING: empties the users table in that database.
const jar = new Map<string, string>();
const requestHeaders = new Map<string, string>();
jest.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
  }),
  headers: async () => ({ get: (name: string) => requestHeaders.get(name) ?? null }),
}));
jest.mock("@/services/settings", () => ({ getSettings: jest.fn() }));
jest.mock("@/lib/email/send", () => ({ sendMail: jest.fn() }));
const afterTasks: (() => unknown)[] = [];
jest.mock("next/server", () => ({
  ...jest.requireActual("next/server"),
  after: (task: () => unknown) => void afterTasks.push(task),
}));

import { execFileSync, spawnSync } from "node:child_process";
import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { changePassword, signOutOtherDevices, updateProfile } from "@/actions/account";
import { addUser, createFirstAccount, createPasswordLink, deleteUser, updateUser } from "@/actions/users";
import { db } from "@/db";
import { quotations, users } from "@/db/schema";
import { authMode, forgetAccounts, viewerOf } from "@/lib/auth/accounts";
import { getViewer } from "@/lib/auth/guard";
import { sendMail } from "@/lib/email/send";
import { hashPassword } from "@/lib/server/password";
import { getSettings } from "@/services/settings";
import { eventActor, recordQuoteEvent } from "@/services/events";
import { getQuoteById } from "@/services/quotes";
import { findUserByLink, listUsers } from "@/services/users";
import { describeDb, useTestDatabase } from "../../helpers/test-database";
import { testSettings } from "../actions/helpers";

// Passwords are really hashed here, a dozen in some tests: a busy machine needs more than 5 s.
jest.setTimeout(30_000);

const ORIGINAL_ENV = { ...process.env };
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery";
const mockSettings = getSettings as jest.Mock;
const mockSend = sendMail as jest.Mock;

let hash: string;

type Person = { id: number; name: string; email: string };
async function person(name: string, overrides: Partial<typeof users.$inferInsert> = {}): Promise<Person> {
  const [row] = await db
    .insert(users)
    .values({ name, email: `${name.toLowerCase()}@acme.test`, passwordHash: hash, ...overrides })
    .returning({ id: users.id, name: users.name, email: users.email });
  forgetAccounts();
  return row;
}

type Post = (req: NextRequest) => Promise<Response>;
// Fresh modules per test: the limits are module-level state.
function routes(): { login: Post; setup: Post; forgot: Post } {
  let login!: Post;
  let setup!: Post;
  let forgot!: Post;
  jest.isolateModules(() => {
    login = jest.requireActual("@/app/api/auth/login/route").POST;
    setup = jest.requireActual("@/app/api/auth/setup/route").POST;
    forgot = jest.requireActual("@/app/api/auth/forgot/route").POST;
  });
  return { login, setup, forgot };
}

function form(path: string, fields: Record<string, string>, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`${BASE}${path}`, {
    method: "POST",
    body: new URLSearchParams({ locale: "en", ...fields }),
    headers: {
      host: "localhost:3000",
      origin: BASE,
      "content-type": "application/x-www-form-urlencoded",
      ...headers,
    },
  });
}

function cookieOf(res: Response, name: string): string | undefined {
  return res.headers
    .getSetCookie()
    .map((c) => new RegExp(`^${name}=([^;]*)`).exec(c)?.[1])
    .find((v) => v !== undefined);
}

/** Signs this test's Server Actions in as `email`. */
async function signInAs(email: string, password = PASSWORD): Promise<void> {
  const res = await routes().login(form("/api/auth/login", { email, password }));
  const session = cookieOf(res, "qs_session");
  if (!session) throw new Error(`could not sign in: ${res.headers.get("location")}`);
  jar.set("qs_session", session);
}

describeDb("user accounts against Postgres", () => {
  useTestDatabase();

  beforeAll(async () => {
    process.env.AUTH_SECRET = "0123456789abcdef0123456789abcdef";
    hash = await hashPassword(PASSWORD);
  });

  beforeEach(async () => {
    process.env.APP_PASSWORD = "shared";
    await db.execute(sql`delete from users`);
    forgetAccounts();
    jar.clear();
    requestHeaders.clear();
    requestHeaders.set("origin", BASE);
    requestHeaders.set("host", "localhost:3000");
    mockSettings.mockResolvedValue(testSettings({ mail: { ...testSettings().mail, enabled: false } }));
    mockSend.mockReset().mockResolvedValue({ ok: true });
    afterTasks.length = 0;
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  describe("signing in", () => {
    it("lets a user in with their own password, whatever the case of the address", async () => {
      const alice = await person("Alice", { role: "admin" });
      expect(await authMode()).toBe("accounts");
      const res = await routes().login(
        form("/api/auth/login", { email: " ALICE@acme.test ", password: PASSWORD, next: "/en/quotes" })
      );
      expect(res.headers.get("location")).toBe("/en/quotes");
      const viewer = await viewerOf("accounts", cookieOf(res, "qs_session"));
      expect(viewer).toEqual({ user: { ...alice, role: "admin" }, isAdmin: true });
      expect((await listUsers())[0].lastSignInAt).not.toBeNull();
    });

    it("says the same for a wrong password, an unknown address, a former user and someone invited", async () => {
      await person("Alice");
      await person("Gone", { active: false });
      await person("New", { passwordHash: null });
      const { login } = routes();
      for (const fields of [
        { email: "alice@acme.test", password: "nope" },
        { email: "nobody@acme.test", password: PASSWORD },
        { email: "gone@acme.test", password: PASSWORD },
        { email: "new@acme.test", password: "" },
        { email: "al\u0000ice@acme.test", password: PASSWORD },
      ]) {
        const res = await login(form("/api/auth/login", fields, { "x-forwarded-for": fields.email.slice(0, 2) }));
        expect(res.headers.get("location")).toBe("/en/login?error=invalid&next=%2Fen");
        expect(cookieOf(res, "qs_session")).toBeUndefined();
      }
    });

    it("no longer opens to the shared password", async () => {
      await person("Alice");
      const res = await routes().login(form("/api/auth/login", { password: "shared" }));
      expect(res.headers.get("location")).toMatch(/error=invalid/);
    });

    it("explains a server without AUTH_SECRET instead of failing", async () => {
      await person("Alice");
      const secret = process.env.AUTH_SECRET;
      delete process.env.AUTH_SECRET;
      try {
        const res = await routes().login(form("/api/auth/login", { email: "alice@acme.test", password: PASSWORD }));
        expect(res.headers.get("location")).toMatch(/error=config/);
      } finally {
        process.env.AUTH_SECRET = secret;
      }
    });

    it("stops guesses at one account from anywhere, but not its owner's own browser", async () => {
      await person("Alice");
      const { login } = routes();
      const first = await login(form("/api/auth/login", { email: "alice@acme.test", password: PASSWORD }));
      const device = cookieOf(first, "qs_device");
      const guess = (i: number) =>
        login(
          form("/api/auth/login", { email: "alice@acme.test", password: `guess ${i}` }, { "x-forwarded-for": `10.0.0.${i}` })
        );
      for (let i = 0; i < 10; i++) expect((await guess(i)).headers.get("location")).toMatch(/error=invalid/);
      expect((await guess(11)).headers.get("location")).toMatch(/error=throttled/);
      const own = await login(
        form(
          "/api/auth/login",
          { email: "alice@acme.test", password: PASSWORD },
          { "x-forwarded-for": "10.0.0.99", cookie: `qs_device=${device}` }
        )
      );
      expect(own.headers.get("location")).toBe("/en");
    });

    it("does not take a colleague's browser for a known one", async () => {
      await person("Alice", { role: "admin" });
      await person("Mallory");
      const { login } = routes();
      const mallory = await login(form("/api/auth/login", { email: "mallory@acme.test", password: PASSWORD }));
      const cookie = `qs_device=${cookieOf(mallory, "qs_device")}`;
      const results: string[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await login(form("/api/auth/login", { email: "alice@acme.test", password: `guess ${i}` }, { cookie }));
        results.push(/error=(\w+)/.exec(res.headers.get("location") ?? "")![1]);
      }
      // Five per address, like a browser that was never seen before.
      expect(results).toEqual(["invalid", "invalid", "invalid", "invalid", "invalid", "throttled"]);
      const known = await login(form("/api/auth/login", { email: "mallory@acme.test", password: PASSWORD }, { cookie }));
      expect(known.headers.get("location")).toBe("/en");
    });
  });

  describe("the first account", () => {
    const first = { name: "Alice", email: "Alice@Acme.test", password: PASSWORD };

    beforeEach(() => {
      delete process.env.APP_PASSWORD;
    });

    it("makes its owner an administrator and signs this browser in", async () => {
      expect(await createFirstAccount(first)).toEqual({ success: true });
      expect(await authMode()).toBe("accounts");
      expect(await getViewer()).toMatchObject({ user: { name: "Alice", email: "alice@acme.test" }, isAdmin: true });
      jar.clear();
      expect(await getViewer()).toBeNull();
    });

    it("happens once, even when two people try at the same time", async () => {
      const results = await Promise.all([
        createFirstAccount(first),
        createFirstAccount({ ...first, email: "bob@acme.test" }),
      ]);
      expect(results.filter((r) => r.success)).toHaveLength(1);
      expect(await listUsers()).toHaveLength(1);
    });

    it("needs AUTH_SECRET, a real address and a long enough password", async () => {
      expect(await createFirstAccount({ ...first, email: "nope", password: "short" })).toEqual({
        success: false,
        code: "VALIDATION",
        fieldErrors: { email: ["invalidEmail"], password: ["passwordTooShort"] },
      });
      const secret = process.env.AUTH_SECRET;
      delete process.env.AUTH_SECRET;
      try {
        expect(await createFirstAccount(first)).toMatchObject({ fieldErrors: { password: ["needsAuthSecret"] } });
      } finally {
        process.env.AUTH_SECRET = secret;
      }
      expect(await listUsers()).toHaveLength(0);
    });
  });

  describe("inviting", () => {
    beforeEach(async () => {
      await person("Alice", { role: "admin" });
      await signInAs("alice@acme.test");
    });

    it("adds a user who then chooses a password through a link that works once", async () => {
      const added = await addUser({ name: "Bob", email: "bob@acme.test", role: "member", locale: "zh-TW" });
      if (!added.success) throw new Error(JSON.stringify(added));
      expect(added.link.mail).toBe("off");
      const { token } = added.link;
      expect(await findUserByLink(token)).toEqual({ name: "Bob", email: "bob@acme.test", invited: true });
      // Only a hash is stored.
      const [row] = await db.select().from(users).where(sql`${users.name} = 'Bob'`);
      expect(JSON.stringify(row)).not.toContain(token);

      const { setup } = routes();
      const short = await setup(form("/api/auth/setup", { token, password: "short" }));
      expect(short.headers.get("location")).toBe(`/en/join/${token}?error=passwordTooShort`);
      const done = await setup(form("/api/auth/setup", { token, password: "a new password" }));
      expect(done.headers.get("location")).toBe("/en");
      expect(await viewerOf("accounts", cookieOf(done, "qs_session"))).toMatchObject({
        user: { name: "Bob" },
        isAdmin: false,
      });

      const again = await setup(form("/api/auth/setup", { token, password: "another password" }));
      expect(again.headers.get("location")).toBe(`/en/join/${token}?error=expired`);
      await expect(signInAs("bob@acme.test", "a new password")).resolves.toBeUndefined();
    });

    it("refuses an expired link, and one belonging to a deactivated user", async () => {
      const { id } = await person("Bob", { passwordHash: null });
      const link = await createPasswordLink({ id, locale: "en" });
      if (!link.success) throw new Error("no link");
      await db.update(users).set({ linkExpiresAt: new Date(Date.now() - 1000) }).where(sql`${users.id} = ${id}`);
      expect(await findUserByLink(link.link.token)).toBeNull();

      const second = await createPasswordLink({ id, locale: "en" });
      if (!second.success) throw new Error("no link");
      expect(await findUserByLink(link.link.token)).toBeNull();
      expect(await updateUser({ id, active: false })).toMatchObject({ success: true });
      expect(await updateUser({ id, active: true })).toMatchObject({ success: true });
      expect(await findUserByLink(second.link.token)).toBeNull();
    });

    it("cancels the link when the address it went to is corrected", async () => {
      const added = await addUser({ name: "Bob", email: "bbo@acme.test", role: "member", locale: "en" });
      if (!added.success) throw new Error("not added");
      const { token } = added.link;
      const { id } = (await listUsers()).find((u) => u.name === "Bob")!;
      const kept = { success: true, linkCancelled: false };
      // The edit dialog sends every field; only another address counts.
      expect(await updateUser({ id, name: "Bobby", email: " BBO@acme.test ", role: "admin" })).toEqual(kept);
      expect(await findUserByLink(token)).toMatchObject({ name: "Bobby" });

      expect(await updateUser({ id, email: "bob@acme.test" })).toEqual({ success: true, linkCancelled: true });
      expect(await findUserByLink(token)).toBeNull();
      const used = await routes().setup(form("/api/auth/setup", { token, password: "a new password" }));
      expect(used.headers.get("location")).toMatch(/error=expired/);
      // Nothing left to cancel.
      expect(await updateUser({ id, email: "bob@acme.example" })).toEqual(kept);
    });

    it("emails the link when email is set up, and says so when that fails", async () => {
      mockSettings.mockResolvedValue(testSettings());
      const added = await addUser({ name: "Bob", email: "bob@acme.test", role: "member", locale: "zh-TW" });
      if (!added.success) throw new Error("not added");
      expect(added.link.mail).toBe("sent");
      const [, message] = mockSend.mock.calls[0];
      expect(message).toMatchObject({ to: ["bob@acme.test"], replyTo: "alice@acme.test" });
      expect(message.html).toContain(`${BASE}/zh-TW/join/${added.link.token}`);
      expect(message.text).toContain(`${BASE}/zh-TW/join/${added.link.token}`);

      mockSend.mockResolvedValue({ ok: false, reason: "recipient", detail: "550 no such user" });
      const error = jest.spyOn(console, "error").mockImplementation(() => {});
      const again = await createPasswordLink({ id: (await listUsers()).find((u) => u.name === "Bob")!.id, locale: "en" });
      error.mockRestore();
      expect(again).toMatchObject({ success: true, link: { mail: "recipient" } });
    });

    it("never puts another site's address in the email", async () => {
      mockSettings.mockResolvedValue(testSettings());
      requestHeaders.set("origin", "https://evil.example");
      const added = await addUser({ name: "Bob", email: "bob@acme.test", role: "member", locale: "en" });
      expect(added).toMatchObject({ success: true, link: { mail: "off" } });
      expect(mockSend).not.toHaveBeenCalled();
    });

    it("refuses a second account for the same address", async () => {
      const taken = { success: false, code: "VALIDATION", fieldErrors: { email: ["emailTaken"] } };
      expect(await addUser({ name: "A2", email: "ALICE@acme.test", role: "member", locale: "en" })).toEqual(taken);
      const bob = await person("Bob");
      expect(await updateUser({ id: bob.id, email: "alice@acme.test" })).toEqual(taken);
    });

    it("refuses a name that looks like a colleague's", async () => {
      await db.update(users).set({ name: "Alice Lin" });
      const taken = { success: false, code: "VALIDATION", fieldErrors: { name: ["nameTaken"] } };
      for (const name of ["Alice Lin", "alice  LIN", "Ａｌｉｃｅ Ｌｉｎ", "Ali\u200bce Lin\u2060"]) {
        expect(await addUser({ name, email: "b@acme.test", role: "member", locale: "en" })).toEqual(taken);
      }
      const bob = await person("Bob");
      expect(await updateUser({ id: bob.id, name: "ALICE LIN" })).toEqual(taken);
      expect((await listUsers()).map((u) => u.name).sort()).toEqual(["Alice Lin", "Bob"]);
      // The own name is not somebody else's.
      expect(await updateUser({ id: bob.id, name: "BOB" })).toMatchObject({ success: true });
      await signInAs("bob@acme.test");
      expect(await updateProfile({ name: "alice lin" })).toEqual(taken);
      expect(await updateProfile({ name: "Bob" })).toEqual({ success: true });
    });
  });

  describe("a forgotten password", () => {
    const LINK = /https?:\/\/[^\s"<]+\/join\/([A-Za-z0-9_-]+)/;
    /** Asks for a link and lets the app finish what it does after answering. */
    async function ask(email: string, { forgot = routes().forgot, headers = {} as Record<string, string> } = {}) {
      const res = await forgot(form("/api/auth/forgot", { email }, headers));
      for (const task of afterTasks.splice(0)) await task();
      return res.headers.get("location");
    }
    const mailed = () => mockSend.mock.calls.map(([, { to, text }]) => ({ to, link: LINK.exec(text) }));

    beforeEach(() => {
      mockSettings.mockResolvedValue(testSettings());
    });

    it("sends a link that works once and signs every device out", async () => {
      const alice = await person("Alice", { appOrigin: BASE });
      await signInAs("alice@acme.test");
      const before = jar.get("qs_session");
      expect(await ask(" Alice@ACME.test ")).toBe("/en/forgot-password?sent=1");
      expect(await ask("alice@acme.test")).toBe("/en/forgot-password?sent=1");
      const [first, second] = mailed();
      expect(first.to).toEqual(["alice@acme.test"]);
      expect(first.link![0]).toBe(`${BASE}/en/join/${first.link![1]}`);
      // The first one still works after asking twice.
      const token = first.link![1];
      expect(await findUserByLink(token)).toEqual({ name: "Alice", email: "alice@acme.test", invited: false });

      const { setup } = routes();
      const done = await setup(form("/api/auth/setup", { token, password: "a new password" }));
      expect(await viewerOf("accounts", cookieOf(done, "qs_session"))).toMatchObject({ user: { id: alice.id } });
      expect(await viewerOf("accounts", before)).toBeNull();
      for (const used of [token, second.link![1]]) {
        const again = await setup(form("/api/auth/setup", { token: used, password: "another password" }));
        expect(again.headers.get("location")).toBe(`/en/join/${used}?error=expired`);
      }
      await expect(signInAs("alice@acme.test", "a new password")).resolves.toBeUndefined();
    });

    it("answers the same whether there is an account or not, and before it looks", async () => {
      await person("Alice", { appOrigin: BASE });
      await person("Gone", { appOrigin: BASE, active: false });
      const { forgot } = routes();
      const answers = new Set<string | null>();
      for (const email of ["alice@acme.test", "gone@acme.test", "nobody@acme.test"]) {
        const res = await forgot(form("/api/auth/forgot", { email }));
        expect(mockSend).not.toHaveBeenCalled();
        answers.add(`${res.status} ${res.headers.get("location")}`);
      }
      expect([...answers]).toEqual(["303 /en/forgot-password?sent=1"]);
      for (const task of afterTasks.splice(0)) await task();
      expect(mailed().map((m) => m.to)).toEqual([["alice@acme.test"]]);
    });

    it("lets one user use a link at the same moment only once", async () => {
      await person("Alice", { appOrigin: BASE });
      await ask("alice@acme.test");
      const token = mailed()[0].link![1];
      const { setup } = routes();
      const results = await Promise.all(
        ["first password", "second password"].map((password) => setup(form("/api/auth/setup", { token, password })))
      );
      expect(results.map((r) => r.headers.get("location")).sort()).toEqual(["/en", `/en/join/${token}?error=expired`]);
    });

    it("ends the link after an hour, with another address, and when access is taken away", async () => {
      const alice = await person("Alice", { appOrigin: BASE });
      const newLink = async () => {
        mockSend.mockClear();
        await ask("alice@acme.test");
        return mailed()[0].link![1];
      };
      const change = (values: Partial<typeof users.$inferInsert>) =>
        db.update(users).set(values).where(sql`${users.id} = ${alice.id}`);

      const token = await newLink();
      const now = Date.now();
      const clock = jest.spyOn(Date, "now").mockReturnValue(now + 59 * 60_000);
      expect(await findUserByLink(token)).not.toBeNull();
      clock.mockReturnValue(now + 60 * 60_000);
      expect(await findUserByLink(token)).toBeNull();
      clock.mockRestore();

      await change({ email: "alice@acme.example" });
      expect(await findUserByLink(token)).toBeNull();
      await change({ email: "alice@acme.test", active: false });
      expect(await findUserByLink(token)).toBeNull();
      await change({ active: true, sessionVersion: 2 });
      expect(await findUserByLink(token)).toBeNull();
    });

    it("leaves the link of an administrator alone, and also lets someone in whose invitation ran out", async () => {
      await person("Alice", { role: "admin" });
      await signInAs("alice@acme.test");
      const added = await addUser({ name: "Bob", email: "bob@acme.test", role: "member", locale: "en" });
      if (!added.success) throw new Error("not added");
      mockSend.mockClear();
      await ask("bob@acme.test");
      expect(await findUserByLink(added.link.token)).not.toBeNull();
      // Bob has never signed in: it leads to the address the administrator uses.
      const [{ link }] = mailed();
      expect(link![0]).toMatch(new RegExp(`^${BASE}/en/join/`));
      const done = await routes().setup(form("/api/auth/setup", { token: link![1], password: "a new password" }));
      expect(done.headers.get("location")).toBe("/en");
      expect(await findUserByLink(added.link.token)).toBeNull();
    });

    it("only links to an address this user has signed in at, or the one in Settings", async () => {
      await person("Alice");
      const { login } = routes();
      const evil = { host: "evil.example", origin: "https://evil.example" };
      const known = { host: "quote.acme.test", origin: "https://quote.acme.test" };
      const warn = jest.spyOn(console, "warn").mockImplementation(() => {});

      // Never signed in and nothing in Settings: no address is safe.
      expect(await ask("alice@acme.test", { headers: evil })).toBe("/en/forgot-password?sent=1");
      expect(mockSend).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();

      // A wrong password proves nothing about the address.
      await login(form("/api/auth/login", { email: "alice@acme.test", password: "nope" }, evil));
      await login(form("/api/auth/login", { email: "alice@acme.test", password: PASSWORD }, known));
      const linkFor = async (headers: Record<string, string>) => {
        mockSend.mockClear();
        await ask("alice@acme.test", { headers });
        return new URL(mailed()[0].link![0]).origin;
      };
      expect(await linkFor(evil)).toBe(known.origin);

      const settings = testSettings();
      const office = { host: "10.0.0.5:3000", origin: "http://10.0.0.5:3000" };
      mockSettings.mockResolvedValue({ ...settings, quote: { ...settings.quote, publicUrl: office.origin } });
      expect(await linkFor(evil)).toBe(known.origin);
      expect(await linkFor(office)).toBe(office.origin);
      expect(await linkFor(known)).toBe(known.origin);
    });

    it("limits how often, for any address typed", async () => {
      await person("Alice", { appOrigin: BASE });
      const { forgot } = routes();
      const askFrom = (email: string, ip: string) => ask(email, { forgot, headers: { "x-forwarded-for": ip } });
      for (const email of ["alice@acme.test", "nobody@acme.test"]) {
        for (let i = 1; i <= 3; i++) expect(await askFrom(email, `10.0.0.${i}`)).toMatch(/sent=1$/);
        expect(await askFrom(email.toUpperCase(), "10.0.0.4")).toBe("/en/forgot-password?error=throttled&retry=60");
      }
      expect(mockSend).toHaveBeenCalledTimes(3);
      const results = [];
      for (let i = 1; i <= 11; i++) results.push(await askFrom(`someone${i}@acme.test`, "10.0.0.9"));
      expect(results[9]).toMatch(/sent=1$/);
      expect(results[10]).toMatch(/error=throttled&retry=15$/);
    });

    it("is not there without accounts, without a way to send email, and for other sites", async () => {
      expect(await ask("alice@acme.test")).toBe("/en/login");
      await person("Alice", { appOrigin: BASE });
      mockSettings.mockResolvedValue(testSettings({ mail: { ...testSettings().mail, enabled: false } }));
      expect(await ask("alice@acme.test")).toBe("/en/login");
      mockSettings.mockResolvedValue(testSettings());
      expect(await ask("not an address")).toBe("/en/forgot-password?error=invalidEmail");
      const foreign = await routes().forgot(
        form("/api/auth/forgot", { email: "alice@acme.test" }, { origin: "https://evil.example" })
      );
      expect(foreign.status).toBe(403);
      expect(afterTasks).toHaveLength(0);
      expect(mockSend).not.toHaveBeenCalled();
    });
  });

  describe("managing users", () => {
    it("is for administrators", async () => {
      const alice = await person("Alice", { role: "admin" });
      await person("Bob");
      await signInAs("bob@acme.test");
      const forbidden = { success: false, code: "FORBIDDEN" };
      expect(await addUser({ name: "C", email: "c@acme.test", role: "admin", locale: "en" })).toMatchObject(forbidden);
      expect(await updateUser({ id: alice.id, role: "member" })).toMatchObject(forbidden);
      expect(await createPasswordLink({ id: alice.id, locale: "en" })).toMatchObject(forbidden);
      expect(await deleteUser(alice.id)).toMatchObject(forbidden);
      expect(await createFirstAccount({ name: "C", email: "c@acme.test", password: PASSWORD })).toMatchObject(forbidden);
      expect(await listUsers()).toHaveLength(2);
    });

    it("never leaves the system without an administrator", async () => {
      const alice = await person("Alice", { role: "admin" });
      await signInAs("alice@acme.test");
      for (const attempt of [
        updateUser({ id: alice.id, role: "member" }),
        updateUser({ id: alice.id, active: false }),
        deleteUser(alice.id),
      ]) {
        expect(await attempt).toMatchObject({ success: false, code: "SELF" });
      }
      // Two administrators removing each other at the same moment: one of them stays.
      const bob = await person("Bob", { role: "admin" });
      const asAlice = jar.get("qs_session")!;
      const removeBob = deleteUser(bob.id);
      await signInAs("bob@acme.test");
      const removeAlice = deleteUser(alice.id);
      const results = await Promise.all([removeBob, removeAlice]);
      expect(results.filter((r) => r.success)).toHaveLength(1);
      expect((await listUsers()).filter((u) => u.role === "admin")).toHaveLength(1);
      expect(asAlice).toBeTruthy();
    });

    it("signs a user out at once when they are deactivated, for good", async () => {
      await person("Alice", { role: "admin" });
      const bob = await person("Bob");
      await signInAs("bob@acme.test");
      const bobsSession = jar.get("qs_session");
      expect(await viewerOf("accounts", bobsSession)).not.toBeNull();
      await signInAs("alice@acme.test");
      expect(await updateUser({ id: bob.id, active: false })).toMatchObject({ success: true });
      expect(await viewerOf("accounts", bobsSession)).toBeNull();
      expect(await updateUser({ id: bob.id, active: true })).toMatchObject({ success: true });
      expect(await viewerOf("accounts", bobsSession)).toBeNull();
    });

    it("applies a new role straight away", async () => {
      await person("Alice", { role: "admin" });
      const bob = await person("Bob");
      await signInAs("bob@acme.test");
      const bobsSession = jar.get("qs_session");
      await signInAs("alice@acme.test");
      await updateUser({ id: bob.id, role: "admin", name: "Robert" });
      expect(await viewerOf("accounts", bobsSession)).toMatchObject({ user: { name: "Robert" }, isAdmin: true });
    });
  });

  describe("the activity log", () => {
    it("names the account that did it, whatever it was called at that moment", async () => {
      await person("Alice", { role: "admin" });
      const bob = await person("Bob");
      const [{ id }] = await db
        .insert(quotations)
        .values({ quotationNumber: `LOG-${Date.now()}`, salesperson: "", validUntil: "2099-12-31" })
        .returning({ id: quotations.id });
      const actors = async () => (await getQuoteById(id))!.events.map(eventActor);
      try {
        await signInAs("bob@acme.test");
        expect(await updateProfile({ name: "Alicia" })).toEqual({ success: true });
        await recordQuoteEvent(db, (await getViewer())!, id, "updated");
        expect(await actors()).toEqual(["Alicia"]);
        expect(await updateProfile({ name: "Bob" })).toEqual({ success: true });
        expect(await actors()).toEqual(["Bob"]);

        await signInAs("alice@acme.test");
        await recordQuoteEvent(db, (await getViewer())!, id, "updated");
        expect(await deleteUser(bob.id)).toEqual({ success: true });
        expect(await actors()).toEqual(["Alice", "Bob"]);
      } finally {
        await db.delete(quotations).where(sql`${quotations.id} = ${id}`);
      }
    });
  });

  describe("scripts/password-link.mjs", () => {
    const run = (...args: string[]) =>
      spawnSync(process.execPath, ["scripts/password-link.mjs", ...args], {
        encoding: "utf8",
        env: process.env,
      });

    it("lets a locked-out user back in, as an administrator if asked to", async () => {
      const bob = await person("Bob", { active: false });
      const out = execFileSync(process.execPath, ["scripts/password-link.mjs", "BOB@acme.test", "--admin"], {
        encoding: "utf8",
        env: process.env,
      });
      const token = /\/join\/([A-Za-z0-9_-]{43})\n/.exec(out)![1];
      expect(await findUserByLink(token)).toMatchObject({ name: "Bob" });
      const res = await routes().setup(form("/api/auth/setup", { token, password: "a new password" }));
      expect(await viewerOf("accounts", cookieOf(res, "qs_session"))).toMatchObject({
        user: { id: bob.id, role: "admin" },
        isAdmin: true,
      });
    });

    it("lists who there is, and fails for an address nobody has", async () => {
      expect(run()).toMatchObject({ status: 1, stderr: expect.stringContaining("APP_PASSWORD") });
      await person("Bob");
      expect(run()).toMatchObject({ status: 0, stdout: expect.stringContaining("bob@acme.test  Bob (member)") });
      const unknown = run("nobody@acme.test");
      expect(unknown.status).toBe(1);
      expect(unknown.stderr).toContain("nobody@acme.test");
      expect(unknown.stdout).toContain("bob@acme.test");
    });
  });

  describe("the own account", () => {
    it("changes the name", async () => {
      await person("Bob");
      await signInAs("bob@acme.test");
      expect(await updateProfile({ name: "  Bob Lin  " })).toEqual({ success: true });
      expect((await getViewer())?.user?.name).toBe("Bob Lin");
      for (const name of [" ", "\u200b\u2060", "---"]) {
        expect(await updateProfile({ name })).toMatchObject({ code: "VALIDATION" });
      }
    });

    it("changes the password after checking the current one, and signs other devices out", async () => {
      await person("Bob");
      await signInAs("bob@acme.test");
      const other = jar.get("qs_session");
      expect(await changePassword({ current: "wrong", next: "a new password" })).toEqual({
        success: false,
        code: "VALIDATION",
        fieldErrors: { current: ["wrongPassword"] },
      });
      expect(await changePassword({ current: PASSWORD, next: "a new password" })).toEqual({ success: true });
      expect(await viewerOf("accounts", other)).toBeNull();
      expect((await getViewer())?.user?.name).toBe("Bob");
      await expect(signInAs("bob@acme.test")).rejects.toThrow("error=invalid");
      await expect(signInAs("bob@acme.test", "a new password")).resolves.toBeUndefined();
    });

    it("limits guesses at the current password", async () => {
      await person("Bob");
      await signInAs("bob@acme.test");
      for (let i = 0; i < 5; i++) {
        expect(await changePassword({ current: `guess ${i}`, next: "a new password" })).toMatchObject({ code: "VALIDATION" });
      }
      expect(await changePassword({ current: PASSWORD, next: "a new password" })).toMatchObject({ code: "RATE_LIMITED" });
    });

    it("signs out other devices and stays signed in here", async () => {
      await person("Bob");
      await signInAs("bob@acme.test");
      const other = jar.get("qs_session");
      expect(await signOutOtherDevices()).toEqual({ success: true });
      expect(await viewerOf("accounts", other)).toBeNull();
      expect(await getViewer()).not.toBeNull();
    });

    it("does not exist with the shared password", async () => {
      delete process.env.APP_PASSWORD;
      expect(await updateProfile({ name: "X" })).toMatchObject({ code: "FORBIDDEN" });
      expect(await signOutOtherDevices()).toMatchObject({ code: "FORBIDDEN" });
    });
  });
});
