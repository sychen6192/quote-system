import { canShare, newShareKey, shareKeyOf, shareToken } from "@/lib/server/share-token";

const env = { AUTH_SECRET: "0123456789abcdef0123456789abcdef" };

describe("share tokens", () => {
  it("lead back to their key, and to no other", () => {
    const key = newShareKey();
    const token = shareToken(key, env);
    expect(token).toMatch(/^[A-Za-z0-9_-]{36}$/);
    expect(shareKeyOf(token, env)).toBe(key);
    expect(newShareKey()).not.toBe(key);
  });

  it("refuse any change to the key or the signature", () => {
    const token = shareToken(newShareKey(), env);
    for (let i = 0; i < token.length; i++) {
      const other = token[i] === "A" ? "B" : "A";
      expect(shareKeyOf(token.slice(0, i) + other + token.slice(i + 1), env)).toBeNull();
    }
  });

  it.each(["", "abc", "a".repeat(35), "a".repeat(37), `${"a".repeat(35)}=`, `${"a".repeat(35)}/`])(
    "refuse the malformed %p",
    (token) => expect(shareKeyOf(token, env)).toBeNull()
  );

  it("need the same AUTH_SECRET, and one at all", () => {
    const token = shareToken(newShareKey(), env);
    expect(shareKeyOf(token, { AUTH_SECRET: "another-secret-another-secret-12" })).toBeNull();
    expect(shareKeyOf(token, {})).toBeNull();
    expect(canShare(env)).toBe(true);
    // A key derived from the password would let whoever has a link guess at it offline.
    expect(canShare({ APP_PASSWORD: "shared" })).toBe(false);
    expect(() => shareToken(newShareKey(), { APP_PASSWORD: "shared" })).toThrow("AUTH_SECRET");
  });
});
