// Password hashing for user accounts: scrypt from node:crypto, so there is no
// native module to ship. The cost is stored with each hash and can be raised
// later without invalidating anyone's password.
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { MAX_PASSWORD_LENGTH } from "@/lib/schemas/user";

// OWASP's N=2^15, r=8, p=3: 32 MB and roughly 0.1 s, which a Raspberry Pi copes with.
const LOG_N = 15;
const R = 8;
const P = 3;
const KEY_BYTES = 32;
const SALT_BYTES = 16;

const HASH_RE = /^scrypt\$(\d{1,2})\$(\d{1,2})\$(\d{1,2})\$([A-Za-z0-9_-]{16,})\$([A-Za-z0-9_-]{43})$/;

function derive(password: string, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> {
  const options: ScryptOptions = { N: 2 ** logN, r, p, maxmem: 256 * 2 ** logN * r };
  return new Promise((resolve, reject) => {
    // NFKC: the same password typed on another keyboard or system stays the same.
    scrypt(password.normalize("NFKC"), salt, KEY_BYTES, options, (error, key) =>
      error ? reject(error) : resolve(key)
    );
  });
}

/** `scrypt$<log2 N>$<r>$<p>$<salt>$<key>` */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt, LOG_N, R, P);
  return ["scrypt", LOG_N, R, P, salt.toString("base64url"), key.toString("base64url")].join("$");
}

let decoy: Promise<string> | null = null;

/**
 * Constant-time check. Without a hash (unknown address, password not chosen
 * yet) it does the same work and answers false, so the time taken does not
 * tell which addresses have an account.
 */
export async function verifyPassword(password: string, hash: string | null | undefined): Promise<boolean> {
  decoy ??= hashPassword(randomBytes(16).toString("hex"));
  const match = HASH_RE.exec(hash ?? (await decoy));
  if (!match) return false;
  const [, logN, r, p, salt, expected] = match;
  if (password.length > MAX_PASSWORD_LENGTH) return false;
  const key = await derive(password, Buffer.from(salt, "base64url"), Number(logN), Number(r), Number(p));
  return timingSafeEqual(key, Buffer.from(expected, "base64url")) && Boolean(hash);
}
