// Web Crypto only (no node:crypto): imported by proxy.ts, route handlers and
// server actions alike, whatever runtime they end up compiled for.

type Env = Record<string, string | undefined>;

export const SESSION_COOKIE = "qs_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
export const MIN_AUTH_SECRET_LENGTH = 32;

const enc = new TextEncoder();

// docker --env-file keeps quotes literally; strip one layer like lib/config.ts.
export function cleanEnv(raw: string | undefined): string {
  const v = (raw ?? "").trim();
  if (
    v.length >= 2 &&
    ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
  ) {
    return v.slice(1, -1);
  }
  return v;
}

/**
 * A shared password is set. Whether signing in is needed at all, and how, also
 * depends on user accounts: see authMode() in ./accounts.
 */
export function sharedPasswordSet(env: Env = process.env): boolean {
  return cleanEnv(env.APP_PASSWORD) !== "";
}

/** AUTH_SECRET is set: needed for user accounts and for saving credentials. */
export function authSecretSet(env: Env = process.env): boolean {
  return cleanEnv(env.AUTH_SECRET) !== "";
}

// One warning per process, even though proxy, route handlers and actions are
// separate bundles with their own copy of this module.
const WARNED = Symbol.for("quote-system.auth.secret-warned");
function warnOnce(message: string) {
  const g = globalThis as { [WARNED]?: boolean };
  if (g[WARNED]) return;
  g[WARNED] = true;
  console.warn(message);
}

/**
 * The secret that, together with APP_PASSWORD, keys the session HMAC.
 * Without AUTH_SECRET the key depends on the password alone, so a captured
 * cookie would allow an offline guess of the password: still works, but warn.
 */
export function resolveAuthSecret(env: Env = process.env): string {
  const secret = cleanEnv(env.AUTH_SECRET);
  if (secret === "") {
    warnOnce(
      "[auth] AUTH_SECRET is not set; deriving the session key from APP_PASSWORD. " +
        `Set AUTH_SECRET to a random string of at least ${MIN_AUTH_SECRET_LENGTH} characters ` +
        "(e.g. `openssl rand -hex 32`)."
    );
    return `derived-from-app-password:${cleanEnv(env.APP_PASSWORD)}`;
  }
  if (secret.length < MIN_AUTH_SECRET_LENGTH) {
    warnOnce(
      `[auth] AUTH_SECRET is shorter than ${MIN_AUTH_SECRET_LENGTH} characters; use a longer random value.`
    );
  }
  return secret;
}

type CachedKey = { fingerprint: string; key: Promise<CryptoKey> };

function importKey(cache: CachedKey | null, fingerprint: string): CachedKey {
  if (cache?.fingerprint === fingerprint) return cache;
  return {
    fingerprint,
    key: crypto.subtle
      .digest("SHA-256", enc.encode(fingerprint))
      .then((raw) =>
        crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, [
          "sign",
          "verify",
        ])
      ),
  };
}

let cachedKey: CachedKey | null = null;

function hmacKey(env: Env): Promise<CryptoKey> {
  // SHA-256(AUTH_SECRET \0 APP_PASSWORD): the secret gives the key entropy,
  // and mixing in the password means changing it signs everyone out.
  cachedKey = importKey(cachedKey, `${resolveAuthSecret(env)}\0${cleanEnv(env.APP_PASSWORD)}`);
  return cachedKey.key;
}

let cachedUserKey: CachedKey | null = null;

/** Account sessions depend on AUTH_SECRET alone; there is no key without it. */
function userKey(env: Env): Promise<CryptoKey> {
  if (!authSecretSet(env)) throw new Error("AUTH_SECRET is not set");
  cachedUserKey = importKey(cachedUserKey, `quote-system/user-session/v2\0${resolveAuthSecret(env)}`);
  return cachedUserKey.key;
}

function toBase64Url(buf: ArrayBuffer): string {
  let bin = "";
  for (const byte of new Uint8Array(buf)) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function signed(key: Promise<CryptoKey>, payload: string): Promise<string> {
  return `${payload}.${toBase64Url(await crypto.subtle.sign("HMAC", await key, enc.encode(payload)))}`;
}

async function signatureValid(key: Promise<CryptoKey>, payload: string, signature: string): Promise<boolean> {
  const sig = fromBase64Url(signature);
  // The last of 43 base64 chars carries 2 unused bits: accept only the
  // canonical spelling so one token never has several valid forms.
  if (toBase64Url(sig.buffer) !== signature) return false;
  // subtle.verify compares in constant time.
  return crypto.subtle.verify("HMAC", await key, sig, enc.encode(payload));
}

const expiry = (nowMs: number) => Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS;

/** Shared password: `v1.<expUnixSeconds>.<base64url(HMAC-SHA256(key, "v1.<exp>"))>` */
export async function createSessionToken(
  nowMs: number = Date.now(),
  env: Env = process.env
): Promise<string> {
  return signed(hmacKey(env), `v1.${expiry(nowMs)}`);
}

const TOKEN_RE = /^(v1\.(\d{1,12}))\.([A-Za-z0-9_-]{43})$/;

export async function verifySessionToken(
  token: string | undefined | null,
  nowMs: number = Date.now(),
  env: Env = process.env
): Promise<boolean> {
  const m = TOKEN_RE.exec(token ?? "");
  if (!m || Number(m[2]) * 1000 <= nowMs) return false;
  return signatureValid(hmacKey(env), m[1], m[3]);
}

export type UserSession = { userId: number; version: number };

/** Account: `v2.<expUnixSeconds>.<user id>.<session version>.<signature>` */
export async function createUserSessionToken(
  { userId, version }: UserSession,
  nowMs: number = Date.now(),
  env: Env = process.env
): Promise<string> {
  return signed(userKey(env), `v2.${expiry(nowMs)}.${userId}.${version}`);
}

const USER_TOKEN_RE = /^(v2\.(\d{1,12})\.([1-9]\d{0,9})\.([1-9]\d{0,9}))\.([A-Za-z0-9_-]{43})$/;

/**
 * Who the token was issued to. The caller still has to check that the account
 * exists, is active and has this session version.
 */
export async function readUserSessionToken(
  token: string | undefined | null,
  nowMs: number = Date.now(),
  env: Env = process.env
): Promise<UserSession | null> {
  const m = USER_TOKEN_RE.exec(token ?? "");
  if (!m || Number(m[2]) * 1000 <= nowMs || !authSecretSet(env)) return null;
  if (!(await signatureValid(userKey(env), m[1], m[5]))) return null;
  return { userId: Number(m[3]), version: Number(m[4]) };
}

/** Constant-time password check: compares HMACs, never the raw strings. */
export async function passwordMatches(input: string, env: Env = process.env): Promise<boolean> {
  const expected = cleanEnv(env.APP_PASSWORD);
  if (expected === "") return false;
  const key = await hmacKey(env);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(input));
  return crypto.subtle.verify("HMAC", key, mac, enc.encode(expected));
}

// --- Known-device cookie -------------------------------------------------
//
// Set on every successful sign-in and kept long after the session ends. A
// sign-in attempt that carries a valid one is limited per device instead of
// by the (spoofable) client address and the shared cap, so junk attempts
// from elsewhere cannot lock out browsers that have signed in before (OWASP
// "device cookies"). Signed with the session key: a password change forgets
// every device, and it cannot be minted without having signed in.

export const DEVICE_COOKIE = "qs_device";
/** Browsers cap cookie lifetimes at 400 days. */
export const DEVICE_TTL_SECONDS = 60 * 60 * 24 * 400;

const DEVICE_RE = /^(d1\.([A-Za-z0-9_-]{22}))\.([A-Za-z0-9_-]{43})$/;

function randomDeviceId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes.buffer);
}

/** `d1.<id>.<base64url(HMAC-SHA256(key, "d1.<id>"))>`; a new id when none is given. */
export async function createDeviceToken(id?: string, env: Env = process.env): Promise<string> {
  return signed(hmacKey(env), `d1.${id ?? randomDeviceId()}`);
}

/** The device id of a valid token, else null. */
export async function verifyDeviceToken(
  token: string | undefined | null,
  env: Env = process.env
): Promise<string | null> {
  const m = DEVICE_RE.exec(token ?? "");
  if (!m) return null;
  return (await signatureValid(hmacKey(env), m[1], m[3])) ? m[2] : null;
}

/** With accounts, a device is known for one of them: signing in as yourself does not vouch for guesses at a colleague's password. */
export type UserDevice = { userId: number; id: string };

const USER_DEVICE_RE = /^(d2\.([1-9]\d{0,9})\.([A-Za-z0-9_-]{22}))\.([A-Za-z0-9_-]{43})$/;

/** `d2.<user id>.<id>.<signature>`; a new id when none is given. */
export async function createUserDeviceToken(
  { userId, id }: { userId: number; id?: string },
  env: Env = process.env
): Promise<string> {
  return signed(userKey(env), `d2.${userId}.${id ?? randomDeviceId()}`);
}

export async function readUserDeviceToken(
  token: string | undefined | null,
  env: Env = process.env
): Promise<UserDevice | null> {
  const m = USER_DEVICE_RE.exec(token ?? "");
  if (!m || !authSecretSet(env)) return null;
  return (await signatureValid(userKey(env), m[1], m[4])) ? { userId: Number(m[2]), id: m[3] } : null;
}

export type DeviceCookieOptions = {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: "/api/auth";
  maxAge: number;
};

/** Only the auth routes ever need it, so no other request carries it. */
export function deviceCookieOptions(isHttps: boolean): DeviceCookieOptions {
  return { httpOnly: true, sameSite: "lax", secure: isHttps, path: "/api/auth", maxAge: DEVICE_TTL_SECONDS };
}

export type SessionCookieOptions = {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: "/";
  maxAge: number;
};

/**
 * `secure` only when the browser is really on HTTPS: a plain-HTTP LAN install
 * (http://192.168.x.x) would otherwise silently drop the cookie and loop on login.
 */
export function sessionCookieOptions(isHttps: boolean): SessionCookieOptions {
  return { httpOnly: true, sameSite: "lax", secure: isHttps, path: "/", maxAge: SESSION_TTL_SECONDS };
}
