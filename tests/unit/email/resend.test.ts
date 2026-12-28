import { sendViaResend } from "@/lib/email/resend";
import type { MailMessage } from "@/lib/email/types";

const message: MailMessage = {
  from: { name: 'Say "hi" \\ Co\r\nBcc: x@y', email: "quotes@acme.test" },
  to: ["buyer@example.test"],
  cc: [],
  replyTo: "",
  subject: "QT-1",
  html: "<p>hi</p>",
  text: "hi",
  attachments: [{ filename: "q.pdf", content: new TextEncoder().encode("%PDF"), contentType: "application/pdf" }],
};

const mockFetch = jest.fn();
const realFetch = global.fetch;
beforeEach(() => {
  mockFetch.mockReset();
  global.fetch = mockFetch as unknown as typeof fetch;
});
afterAll(() => {
  global.fetch = realFetch;
});

const answer = (status: number, body: unknown) =>
  mockFetch.mockResolvedValue(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

describe("sendViaResend", () => {
  it("posts the message with the key in the header only", async () => {
    answer(200, { id: "1" });
    await expect(sendViaResend("re_secret", message)).resolves.toEqual({ ok: true, refused: [] });
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers.Authorization).toBe("Bearer re_secret");
    expect(init.body).not.toContain("re_secret");
    expect(JSON.parse(init.body)).toEqual({
      from: '"Say \\"hi\\" \\\\ Co Bcc: x@y" <quotes@acme.test>',
      to: ["buyer@example.test"],
      subject: "QT-1",
      html: "<p>hi</p>",
      text: "hi",
      attachments: [
        { filename: "q.pdf", content: Buffer.from("%PDF").toString("base64"), content_type: "application/pdf" },
      ],
    });
  });

  it.each([
    [401, { name: "missing_api_key", message: "Missing API key" }, "auth"],
    [403, { name: "invalid_api_key", message: "API key is invalid" }, "auth"],
    [403, { name: "validation_error", message: "The acme.test domain is not verified." }, "sender"],
    [403, { name: "validation_error", message: "You can only send testing emails to your own email address" }, "sender"],
    [422, { name: "invalid_from_address", message: "Invalid `from` field." }, "sender"],
    [422, { name: "validation_error", message: "Invalid `to` field." }, "recipient"],
    [429, { name: "daily_quota_exceeded", message: "You have reached your daily email sending quota." }, "quota"],
    [413, "", "tooLarge"],
    [500, "<html>oops</html>", "rejected"],
  ])("explains a %s", async (status, body, reason) => {
    answer(status, body);
    const result = await sendViaResend("re_secret", message);
    expect(result).toMatchObject({ ok: false, reason });
    if (!result.ok) expect(result.detail).not.toContain("re_secret");
  });

  it("reports an unreachable service", async () => {
    mockFetch.mockRejectedValue(new TypeError("fetch failed"));
    await expect(sendViaResend("re_secret", message)).resolves.toMatchObject({ ok: false, reason: "connection" });
  });
});
