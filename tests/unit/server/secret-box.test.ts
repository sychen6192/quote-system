import { canStoreSecrets, openSecret, sealSecret } from "@/lib/server/secret-box";

const env = { AUTH_SECRET: "a-long-random-secret" };

describe("secret box", () => {
  it("round-trips a value", () => {
    const sealed = sealSecret("smtpPassword", "密碼 p@ss", env);
    expect(sealed).toMatch(/^v1\.[\w-]+\.[\w-]+$/);
    expect(openSecret("smtpPassword", sealed, env)).toBe("密碼 p@ss");
  });

  it("never seals the same value to the same text", () => {
    expect(sealSecret("smtpPassword", "x", env)).not.toBe(sealSecret("smtpPassword", "x", env));
  });

  it.each<[string, (sealed: string) => string | null]>([
    ["another AUTH_SECRET", (s) => openSecret("smtpPassword", s, { AUTH_SECRET: "other" })],
    ["no AUTH_SECRET", (s) => openSecret("smtpPassword", s, {})],
    ["another name (a value cannot stand in for another)", (s) => openSecret("resendApiKey", s, env)],
    ["a changed value", (s) => openSecret("smtpPassword", s.slice(0, -4) + (s.endsWith("AAAA") ? "BBBB" : "AAAA"), env)],
    ["a cut-off value", (s) => openSecret("smtpPassword", s.slice(0, 20), env)],
    ["an unknown version", (s) => openSecret("smtpPassword", s.replace("v1", "v2"), env)],
    ["not a sealed value", () => openSecret("smtpPassword", "plain text", env)],
    ["an empty value", () => openSecret("smtpPassword", "", env)],
  ])("cannot be opened with %s", (_label, open) => {
    expect(open(sealSecret("smtpPassword", "secret", env))).toBeNull();
  });

  it("needs AUTH_SECRET to store anything", () => {
    expect(canStoreSecrets(env)).toBe(true);
    expect(canStoreSecrets({})).toBe(false);
    expect(canStoreSecrets({ AUTH_SECRET: '""' })).toBe(false);
    expect(() => sealSecret("smtpPassword", "x", {})).toThrow("AUTH_SECRET");
  });
});
