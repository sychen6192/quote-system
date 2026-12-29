import {
  DEVICE_TTL_SECONDS,
  MIN_AUTH_SECRET_LENGTH,
  SESSION_TTL_SECONDS,
  authSecretSet,
  cleanEnv,
  createDeviceToken,
  createSessionToken,
  createUserDeviceToken,
  createUserSessionToken,
  deviceCookieOptions,
  passwordMatches,
  readUserDeviceToken,
  readUserSessionToken,
  resolveAuthSecret,
  sessionCookieOptions,
  sharedPasswordSet,
  verifyDeviceToken,
  verifySessionToken,
} from "@/lib/auth/session";

const WARNED = Symbol.for("quote-system.auth.secret-warned");
const SECRET = "0123456789abcdef0123456789abcdef";
const env = (overrides: Record<string, string | undefined> = {}) => ({
  APP_PASSWORD: "s3cret",
  AUTH_SECRET: SECRET,
  ...overrides,
});

let warn: jest.SpyInstance;
beforeEach(() => {
  delete (globalThis as { [WARNED]?: boolean })[WARNED];
  warn = jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());

describe("cleanEnv / sharedPasswordSet / authSecretSet", () => {
  it("strips whitespace and one layer of matching quotes", () => {
    expect(cleanEnv(undefined)).toBe("");
    expect(cleanEnv("  pw  ")).toBe("pw");
    expect(cleanEnv('"pw"')).toBe("pw");
    expect(cleanEnv("'pw'")).toBe("pw");
    expect(cleanEnv(`"pw'`)).toBe(`"pw'`);
  });

  it("take only a non-empty value for set", () => {
    for (const blank of [undefined, "", "   ", '""']) {
      expect(sharedPasswordSet({ APP_PASSWORD: blank })).toBe(false);
      expect(authSecretSet({ AUTH_SECRET: blank })).toBe(false);
    }
    expect(sharedPasswordSet({ APP_PASSWORD: "x" })).toBe(true);
    expect(authSecretSet({ AUTH_SECRET: "x" })).toBe(true);
  });
});

describe("resolveAuthSecret", () => {
  it("uses AUTH_SECRET as is, without warning", () => {
    expect(resolveAuthSecret(env())).toBe(SECRET);
    expect(warn).not.toHaveBeenCalled();
  });

  it("derives a secret from APP_PASSWORD and warns once per process", () => {
    const a = resolveAuthSecret(env({ AUTH_SECRET: "" }));
    const b = resolveAuthSecret(env({ AUTH_SECRET: undefined }));
    expect(a).toBe(b);
    expect(a).toContain("s3cret");
    expect(resolveAuthSecret(env({ AUTH_SECRET: "", APP_PASSWORD: "other" }))).not.toBe(a);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/AUTH_SECRET is not set/);
  });

  it("warns about a short secret", () => {
    expect(resolveAuthSecret(env({ AUTH_SECRET: "short" }))).toBe("short");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(String(MIN_AUTH_SECRET_LENGTH));
  });
});

describe("session tokens", () => {
  const now = Date.UTC(2026, 9, 9, 12, 0, 0);

  it("has the v1.<exp>.<b64url sig> shape with a 30-day expiry", async () => {
    const token = await createSessionToken(now, env());
    const m = /^v1\.(\d+)\.([A-Za-z0-9_-]{43})$/.exec(token);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBe(Math.floor(now / 1000) + SESSION_TTL_SECONDS);
  });

  it("verifies its own tokens until they expire", async () => {
    const token = await createSessionToken(now, env());
    expect(await verifySessionToken(token, now, env())).toBe(true);
    expect(await verifySessionToken(token, now + (SESSION_TTL_SECONDS - 1) * 1000, env())).toBe(true);
    expect(await verifySessionToken(token, now + SESSION_TTL_SECONDS * 1000, env())).toBe(false);
  });

  it("rejects missing, malformed and tampered tokens", async () => {
    const token = await createSessionToken(now, env());
    const [v, exp, sig] = token.split(".");
    const flipped = sig.slice(0, 10) + (sig[10] === "A" ? "B" : "A") + sig.slice(11);
    for (const bad of [
      undefined,
      null,
      "",
      "garbage",
      `${v}.${exp}`,
      `v2.${exp}.${sig}`,
      `${v}.${Number(exp) + 1}.${sig}`, // extended expiry, old signature
      `${v}.${exp}.${flipped}`,
      `${token}x`,
    ]) {
      expect(await verifySessionToken(bad, now, env())).toBe(false);
    }
  });

  it("accepts only the canonical base64url spelling of the signature", async () => {
    const token = await createSessionToken(now, env());
    const last = token.at(-1)!;
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const i = alphabet.indexOf(last);
    // Same decoded bytes: only the 2 unused low bits differ.
    const twin = alphabet[(i & ~3) | ((i + 1) & 3)];
    expect(twin).not.toBe(last);
    expect(await verifySessionToken(token.slice(0, -1) + twin, now, env())).toBe(false);
    expect(await verifySessionToken(token, now, env())).toBe(true);
  });

  it("is invalidated by a password or secret change", async () => {
    const token = await createSessionToken(now, env());
    expect(await verifySessionToken(token, now, env({ APP_PASSWORD: "n3w" }))).toBe(false);
    expect(await verifySessionToken(token, now, env({ AUTH_SECRET: SECRET.toUpperCase() }))).toBe(false);
  });

  it("works with a derived secret too", async () => {
    const e = env({ AUTH_SECRET: "" });
    const token = await createSessionToken(now, e);
    expect(await verifySessionToken(token, now, e)).toBe(true);
    expect(await verifySessionToken(token, now, env())).toBe(false);
  });
});

describe("passwordMatches", () => {
  it("accepts only the configured password", async () => {
    expect(await passwordMatches("s3cret", env())).toBe(true);
    expect(await passwordMatches("s3cre", env())).toBe(false);
    expect(await passwordMatches("s3cret ", env())).toBe(false);
    expect(await passwordMatches("", env())).toBe(false);
  });

  it("compares against the cleaned env value", async () => {
    expect(await passwordMatches("s3cret", env({ APP_PASSWORD: '"s3cret"' }))).toBe(true);
  });

  it("never matches when auth is disabled", async () => {
    expect(await passwordMatches("", env({ APP_PASSWORD: "" }))).toBe(false);
  });
});

describe("sessionCookieOptions", () => {
  it("is httpOnly, SameSite=Lax, 30 days, Secure only over HTTPS", () => {
    expect(sessionCookieOptions(false)).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
    expect(sessionCookieOptions(true).secure).toBe(true);
  });
});

describe("account sessions", () => {
  const user = { userId: 7, version: 3 };

  it("round-trips who it belongs to", async () => {
    const token = await createUserSessionToken(user, Date.now(), env());
    expect(token).toMatch(/^v2\.\d+\.7\.3\.[A-Za-z0-9_-]{43}$/);
    expect(await readUserSessionToken(token, Date.now(), env())).toEqual(user);
  });

  it("survives a change of the shared password, but not of AUTH_SECRET", async () => {
    const token = await createUserSessionToken(user, Date.now(), env());
    expect(await readUserSessionToken(token, Date.now(), env({ APP_PASSWORD: "other" }))).toEqual(user);
    expect(await readUserSessionToken(token, Date.now(), env({ AUTH_SECRET: "f".repeat(32) }))).toBeNull();
  });

  it("expires after the session lifetime", async () => {
    const now = Date.now();
    const token = await createUserSessionToken(user, now, env());
    expect(await readUserSessionToken(token, now + (SESSION_TTL_SECONDS - 5) * 1000, env())).toEqual(user);
    expect(await readUserSessionToken(token, now + (SESSION_TTL_SECONDS + 1) * 1000, env())).toBeNull();
  });

  it("rejects a token whose user, version, expiry or signature was changed", async () => {
    const [v, exp, id, version, sig] = (await createUserSessionToken(user, Date.now(), env())).split(".");
    for (const bad of [
      undefined,
      null,
      "",
      `${v}.${exp}.8.${version}.${sig}`,
      `${v}.${exp}.${id}.4.${sig}`,
      `${v}.${Number(exp) + 1}.${id}.${version}.${sig}`,
      `${v}.${exp}.${id}.${version}.${sig.replace(/^./, (c) => (c === "A" ? "B" : "A"))}`,
      `${v}.${exp}.0${id}.${version}.${sig}`,
      `v1.${exp}.${sig}`,
    ]) {
      expect(await readUserSessionToken(bad, Date.now(), env())).toBeNull();
    }
  });

  it("does not exist without AUTH_SECRET: APP_PASSWORD alone must not be able to forge one", async () => {
    const bare = { APP_PASSWORD: "s3cret" };
    await expect(createUserSessionToken(user, Date.now(), bare)).rejects.toThrow("AUTH_SECRET");
    const token = await createUserSessionToken(user, Date.now(), env());
    expect(await readUserSessionToken(token, Date.now(), bare)).toBeNull();
  });

  it("is not interchangeable with the shared password's session", async () => {
    const shared = await createSessionToken(Date.now(), env());
    const own = await createUserSessionToken(user, Date.now(), env());
    expect(await readUserSessionToken(shared, Date.now(), env())).toBeNull();
    expect(await verifySessionToken(own, Date.now(), env())).toBe(false);
  });
});

describe("account device tokens", () => {
  it("name the account they are known for", async () => {
    const token = await createUserDeviceToken({ userId: 7 }, env());
    const device = await readUserDeviceToken(token, env());
    expect(device).toEqual({ userId: 7, id: token.split(".")[2] });
    expect(await createUserDeviceToken(device!, env())).toBe(token);
  });

  it("cannot be passed off as another account's, or as a shared-password device", async () => {
    const token = await createUserDeviceToken({ userId: 7 }, env());
    const [v, , id, sig] = token.split(".");
    expect(await readUserDeviceToken(`${v}.8.${id}.${sig}`, env())).toBeNull();
    expect(await verifyDeviceToken(token, env())).toBeNull();
    expect(await readUserDeviceToken(await createDeviceToken(undefined, env()), env())).toBeNull();
    expect(await readUserDeviceToken(token, { APP_PASSWORD: "s3cret" })).toBeNull();
  });
});

describe("device tokens", () => {
  it("round-trips a fresh random id, signed with the session key", async () => {
    const a = await createDeviceToken(undefined, env());
    const b = await createDeviceToken(undefined, env());
    expect(a).toMatch(/^d1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    const id = await verifyDeviceToken(a, env());
    expect(id).toBe(a.split(".")[1]);
    expect(await createDeviceToken(id!, env())).toBe(a);
  });

  it("rejects missing, malformed, tampered and re-keyed tokens", async () => {
    const token = await createDeviceToken(undefined, env());
    const [d, id, sig] = token.split(".");
    for (const bad of [
      undefined,
      null,
      "",
      "garbage",
      `${d}.${id}`,
      `d2.${id}.${sig}`,
      `${d}.${id.replace(/^./, (c) => (c === "A" ? "B" : "A"))}.${sig}`,
      `${d}.${id}.${sig.replace(/^./, (c) => (c === "A" ? "B" : "A"))}`,
    ]) {
      expect(await verifyDeviceToken(bad, env())).toBeNull();
    }
    expect(await verifyDeviceToken(token, env({ APP_PASSWORD: "other" }))).toBeNull();
    expect(await verifyDeviceToken(token, env({ AUTH_SECRET: "f".repeat(32) }))).toBeNull();
  });

  it("is never accepted as a session, nor a session as a device", async () => {
    const device = await createDeviceToken(undefined, env());
    const session = await createSessionToken(Date.now(), env());
    expect(await verifySessionToken(device, Date.now(), env())).toBe(false);
    expect(await verifyDeviceToken(session, env())).toBeNull();
  });

  it("is a long-lived httpOnly cookie scoped to the auth routes", () => {
    expect(deviceCookieOptions(false)).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/api/auth",
      maxAge: DEVICE_TTL_SECONDS,
    });
    expect(deviceCookieOptions(true).secure).toBe(true);
    expect(DEVICE_TTL_SECONDS).toBeLessThanOrEqual(400 * 24 * 60 * 60);
  });
});
