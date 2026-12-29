import crypto from "node:crypto";
import { hashPassword, verifyPassword } from "@/lib/server/password";

describe("password hashing", () => {
  it("accepts the password it was made from and nothing else", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash).toMatch(/^scrypt\$15\$8\$3\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    for (const wrong of ["Correct horse battery", "correct horse battery ", "", "x".repeat(5000)]) {
      expect(await verifyPassword(wrong, hash)).toBe(false);
    }
  });

  it("salts: the same password never gives the same hash", async () => {
    expect(await hashPassword("same password")).not.toBe(await hashPassword("same password"));
  });

  it("treats the same characters typed on another system as the same password", async () => {
    const hash = await hashPassword("Ångström-密碼-１２３");
    expect(await verifyPassword("Ångström-密碼-123", hash)).toBe(true);
  });

  it("says no when there is no usable hash", async () => {
    expect(await verifyPassword("anything", null)).toBe(false);
    expect(await verifyPassword("anything", undefined)).toBe(false);
    for (const broken of ["", "plain", "scrypt$15$8$3$short$key", "bcrypt$15$8$3$aaaaaaaaaaaaaaaaaaaaaa$b"]) {
      expect(await verifyPassword("anything", broken)).toBe(false);
    }
  });

  // Otherwise the time taken would tell which addresses have an account.
  it("does the same work for an unknown account as for a wrong password", async () => {
    const hash = await hashPassword("correct horse battery");
    await verifyPassword("warm up", null);
    const scrypt = jest.spyOn(crypto, "scrypt");
    await verifyPassword("wrong", hash);
    await verifyPassword("wrong", null);
    expect(scrypt).toHaveBeenCalledTimes(2);
    const [known, unknown] = scrypt.mock.calls.map((call) => call[3]);
    expect(unknown).toEqual(known);
    scrypt.mockRestore();
  });
});
