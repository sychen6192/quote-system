import { sendViaSmtp, smtpFailureReason, type SmtpConfig } from "@/lib/email/smtp";
import type { MailMessage } from "@/lib/email/types";
import { startSmtpServer, type SmtpScript, type SmtpServer } from "../../helpers/smtp-server";

let server: SmtpServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

const message: MailMessage = {
  from: { name: '艾克米 "Sales"\r\nBcc: evil@x.test', email: "sales@acme.test" },
  to: ["buyer@example.test"],
  cc: ["boss@acme.test"],
  replyTo: "office@acme.test",
  subject: "報價單 QT-1",
  html: "<p>您好</p>",
  text: "您好",
  attachments: [
    { filename: "報價單-QT-1.pdf", content: new TextEncoder().encode("%PDF-1.7 test"), contentType: "application/pdf" },
  ],
};

async function send(script: SmtpScript = {}, config: Partial<SmtpConfig> = {}, overrides: Partial<MailMessage> = {}) {
  server = await startSmtpServer(script);
  return sendViaSmtp(
    { host: "127.0.0.1", port: server.port, security: "none", user: "sales@acme.test", password: "p@ss word", ...config },
    { ...message, ...overrides }
  );
}

describe("sendViaSmtp", () => {
  it("signs in and delivers the message with its attachment", async () => {
    await expect(send()).resolves.toEqual({ ok: true, refused: [] });
    const { commands, messages } = server!;
    const auth = commands.find((line) => line.startsWith("AUTH PLAIN "))!;
    expect(Buffer.from(auth.slice(11), "base64").toString()).toBe("\0sales@acme.test\0p@ss word");
    expect(commands.filter((line) => line.startsWith("RCPT TO"))).toEqual([
      expect.stringContaining("<buyer@example.test>"),
      expect.stringContaining("<boss@acme.test>"),
    ]);

    const [raw] = messages;
    const headers = raw.slice(0, raw.indexOf("\r\n\r\n")).split(/\r\n(?!\s)/);
    expect(headers.filter((line) => /^bcc:/i.test(line))).toEqual([]);
    expect(headers).toContain("To: buyer@example.test");
    expect(headers).toContain("Cc: boss@acme.test");
    expect(headers).toContain("Reply-To: office@acme.test");
    expect(headers.find((line) => line.startsWith("From:"))).toContain("<sales@acme.test>");
    expect(raw).toContain("Content-Type: application/pdf");
    expect(raw).toContain(Buffer.from("%PDF-1.7 test").toString("base64"));
    expect(raw).toContain("Content-Type: text/plain; charset=utf-8");
    expect(raw).toContain("Content-Type: text/html; charset=utf-8");
  });

  it("does not sign in when no user is set (a relay on the local network)", async () => {
    await expect(send({}, { user: "", password: "" })).resolves.toEqual({ ok: true, refused: [] });
    expect(server!.commands.some((line) => line.startsWith("AUTH"))).toBe(false);
  });

  it.each<[string, SmtpScript, Partial<SmtpConfig>, string, RegExp]>([
    ["a wrong password", { auth: "535 5.7.8 Username and Password not accepted" }, {}, "auth", /5\.7\.8/],
    ["a server that wants a sign-in", { mailFrom: "530 5.7.0 Authentication Required" }, { user: "" }, "auth", /530/],
    ["a sender it does not allow", { mailFrom: "553 5.7.1 Sender address rejected" }, {}, "sender", /rejected/],
    ["Exchange refusing the sender at the end", { accepted: "554 5.2.252 SendAsDenied; not allowed" }, {}, "sender", /SendAsDenied/],
    ["every recipient refused", { rcptTo: () => "550 5.1.1 No such user" }, {}, "recipient", /No such user/],
    ["the daily limit", { accepted: "550 5.4.5 Daily user sending limit exceeded" }, {}, "quota", /5\.4\.5/],
    ["a message over the size limit", { accepted: "552 5.3.4 Message too big" }, {}, "tooLarge", /too big/],
    ["any other refusal", { accepted: "554 5.7.1 Looks like spam" }, {}, "rejected", /spam/],
    ["STARTTLS required but not offered", {}, { security: "starttls" }, "tls", /./],
  ])("explains %s", async (_name, script, config, reason, detail) => {
    const result = await send(script, config);
    expect(result).toMatchObject({ ok: false, reason });
    if (!result.ok) {
      expect(result.detail).toMatch(detail);
      expect(result.detail).not.toContain("p@ss word");
    }
  });

  it("is a failure when only a colleague's copy went out", async () => {
    const result = await send({ rcptTo: (to) => (to === "buyer@example.test" ? "550 5.1.1 No such user" : "250 OK") });
    expect(result).toMatchObject({ ok: false, reason: "recipient", detail: expect.stringContaining("No such user") });
  });

  it("is a success when only a colleague's copy was refused, and says which", async () => {
    await expect(
      send(
        { rcptTo: (to) => (/^boss@/i.test(to) ? "550 5.1.1 No such user" : "250 OK") },
        {},
        { cc: ["Boss@acme.test", "office@acme.test"] }
      )
    ).resolves.toEqual({ ok: true, refused: ["Boss@acme.test"] });
  });

  it("reports a host that does not answer", async () => {
    server = await startSmtpServer();
    const { port } = server;
    await server.close();
    await expect(
      sendViaSmtp({ host: "127.0.0.1", port, security: "none", user: "", password: "" }, message)
    ).resolves.toMatchObject({ ok: false, reason: "connection" });
  });
});

describe("smtpFailureReason", () => {
  it.each([
    [{ code: "ESOCKET", originalCode: "SELF_SIGNED_CERT_IN_CHAIN" }, "tls"],
    [{ code: "ESOCKET", originalCode: "ERR_TLS_CERT_ALTNAME_INVALID" }, "tls"],
    [{ code: "ESOCKET", originalCode: "ERR_SSL_WRONG_VERSION_NUMBER" }, "tls"],
    [{ code: "ESOCKET", originalCode: "ECONNREFUSED" }, "connection"],
    [{ code: "EDNS", originalCode: "ENOTFOUND" }, "connection"],
    [{ code: "ETIMEDOUT", command: "CONN" }, "connection"],
    [new Error("anything else"), "rejected"],
    [undefined, "rejected"],
  ])("%j → %s", (error, reason) => {
    expect(smtpFailureReason(error)).toBe(reason);
  });
});
