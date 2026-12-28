import { resetToken, resetTokenUserId, resetTokenValid } from "@/lib/server/reset-token";

const env = { AUTH_SECRET: "0123456789abcdef0123456789abcdef" };
const NOW = Date.UTC(2027, 0, 1);
const HOUR = 60 * 60 * 1000;
const alice = { id: 7, email: "alice@acme.test", sessionVersion: 3 };
const token = resetToken(alice, new Date(NOW + HOUR), env);

describe("reset tokens", () => {
  it("say whose they are and fit into /join/<token>", () => {
    expect(token).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
    expect(resetTokenUserId(token)).toBe(7);
    expect(resetTokenValid(token, alice, NOW, env)).toBe(true);
    const last = { ...alice, id: 2_147_483_647 };
    const lastToken = resetToken(last, new Date(NOW + HOUR), env);
    expect(resetTokenUserId(lastToken)).toBe(last.id);
    expect(resetTokenValid(lastToken, last, NOW, env)).toBe(true);
  });

  it("end after their time", () => {
    expect(resetTokenValid(token, alice, NOW + HOUR - 1, env)).toBe(true);
    expect(resetTokenValid(token, alice, NOW + HOUR, env)).toBe(false);
  });

  it.each([
    ["another account", { id: 8 }],
    ["another email address", { email: "alice@acme.example" }],
    ["a later session version", { sessionVersion: 4 }],
  ])("do not hold for %s", (_, change) => {
    expect(resetTokenValid(token, { ...alice, ...change }, NOW, env)).toBe(false);
  });

  it("refuse any change, a later end included", () => {
    for (let i = 0; i < token.length; i++) {
      const other = token[i] === "a" ? "b" : "a";
      const changed = token.slice(0, i) + other + token.slice(i + 1);
      const user = { ...alice, id: resetTokenUserId(changed) ?? alice.id };
      expect(resetTokenValid(changed, user, NOW, env)).toBe(false);
    }
  });

  it.each(["", "7", "a".repeat(43), "a".repeat(60), token.slice(0, -1), `${token}a`, token.toUpperCase()])(
    "do not take %p for one of theirs",
    (value) => {
      expect(resetTokenUserId(value)).toBeNull();
      expect(resetTokenValid(value, alice, NOW, env)).toBe(false);
    }
  );

  it("name no account the database cannot have", () => {
    expect(resetTokenUserId(token.replace(/^7/, "zzzzzz"))).toBeNull();
  });

  it("need the same AUTH_SECRET, and one at all", () => {
    expect(resetTokenValid(token, alice, NOW, { AUTH_SECRET: "another-secret-another-secret-12" })).toBe(false);
    expect(resetTokenValid(token, alice, NOW, {})).toBe(false);
    expect(() => resetToken(alice, new Date(NOW), { APP_PASSWORD: "shared" })).toThrow("AUTH_SECRET");
  });
});
