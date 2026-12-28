jest.mock("@/lib/auth/guard", () => ({
  assertAuthenticated: jest.fn(),
  isUnauthenticatedError: (e: unknown) => e instanceof Error && e.message === "UNAUTHENTICATED",
}));
jest.mock("@/lib/email/send", () => ({ sendMail: jest.fn() }));
jest.mock("@/services/settings", () => ({ getSettings: jest.fn() }));

import { assertAuthenticated } from "@/lib/auth/guard";
import { sendMail } from "@/lib/email/send";
import { getSettings } from "@/services/settings";
import { testSettings } from "./helpers";

const mockAuth = assertAuthenticated as jest.Mock;
const mockSend = sendMail as jest.Mock;
const mockSettings = getSettings as jest.Mock;

// The limiter lives in the module: a fresh one per test.
let sendTestEmail: typeof import("@/actions/test-email").sendTestEmail;

beforeEach(async () => {
  jest.clearAllMocks();
  jest.spyOn(console, "error").mockImplementation(() => {});
  mockAuth.mockResolvedValue(undefined);
  mockSend.mockResolvedValue({ ok: true });
  mockSettings.mockResolvedValue(testSettings());
  await jest.isolateModulesAsync(async () => {
    ({ sendTestEmail } = await import("@/actions/test-email"));
  });
});

afterEach(() => jest.restoreAllMocks());

describe("sendTestEmail", () => {
  it("sends one message to the given address with the saved settings", async () => {
    await expect(sendTestEmail({ to: " me@acme.test ", locale: "en" })).resolves.toEqual({ success: true });
    const [mail, message] = mockSend.mock.calls[0];
    expect(mail).toEqual(testSettings().mail);
    expect(message.to).toEqual(["me@acme.test"]);
    expect(message.attachments).toBeUndefined();
    expect(message.subject).toContain("Acme");
  });

  it("passes on why it failed, with the server's own words", async () => {
    mockSend.mockResolvedValue({ ok: false, reason: "auth", detail: "535 5.7.8 Bad credentials" });
    await expect(sendTestEmail({ to: "me@acme.test", locale: "en" })).resolves.toEqual({
      success: false,
      code: "SEND_FAILED",
      reason: "auth",
      detail: "535 5.7.8 Bad credentials",
    });
  });

  it.each([[""], ["nope"], [undefined], ["a@b.test, c@d.test"]])("rejects the address %j", async (to) => {
    await expect(sendTestEmail({ to, locale: "en" })).resolves.toEqual({
      success: false,
      code: "VALIDATION",
      fieldErrors: { to: ["invalidEmail"] },
    });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("says when mail is not set up", async () => {
    mockSettings.mockResolvedValue(testSettings({ mail: { ...testSettings().mail, enabled: false } }));
    await expect(sendTestEmail({ to: "me@acme.test", locale: "en" })).resolves.toMatchObject({ code: "MAIL_DISABLED" });
  });

  it("asks for a sign-in before anything else", async () => {
    mockAuth.mockRejectedValueOnce(new Error("UNAUTHENTICATED"));
    await expect(sendTestEmail({ to: "nope" })).resolves.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mockSettings).not.toHaveBeenCalled();
  });

  it("stops after 15 in 15 minutes", async () => {
    for (let i = 0; i < 15; i++) await sendTestEmail({ to: "me@acme.test", locale: "en" });
    await expect(sendTestEmail({ to: "me@acme.test", locale: "en" })).resolves.toMatchObject({ code: "RATE_LIMITED" });
    expect(mockSend).toHaveBeenCalledTimes(15);
  });
});
