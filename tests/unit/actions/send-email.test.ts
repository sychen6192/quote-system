jest.mock("@/db", () => ({ db: { transaction: jest.fn() } }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/headers", () => ({ headers: jest.fn() }));
jest.mock("@/lib/auth/guard", () => jest.requireActual("../../helpers/guard").guardMock());
jest.mock("@/services/settings", () => ({
  getSettings: jest.fn(),
  getDocumentBranding: jest.fn(),
}));
jest.mock("@/services/quotes", () => ({ getQuoteById: jest.fn() }));
jest.mock("@/lib/pdf/fonts", () => ({ registerPdfFonts: jest.fn(), loadPdfGlyphs: jest.fn(async () => () => true) }));
jest.mock("@react-pdf/renderer", () => ({ renderToBuffer: jest.fn() }));
jest.mock("@/components/pdf/QuotePDFDocument", () => ({ QuotePDFDocument: () => null }));
jest.mock("@/lib/email/send", () => ({ sendMail: jest.fn() }));
jest.mock("@/lib/auth/accounts", () => ({ authMode: jest.fn() }));
jest.mock("@/services/quote-links", () => ({
  ...jest.requireActual("@/services/quote-links"),
  ensureQuoteLink: jest.fn(),
}));

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { renderToBuffer } from "@react-pdf/renderer";
import { sendQuoteEmail } from "@/actions/send-email";
import { db } from "@/db";
import { authMode } from "@/lib/auth/accounts";
import { assertAuthenticated } from "@/lib/auth/guard";
import { SHARED_VIEWER } from "../../helpers/guard";
import { sendMail } from "@/lib/email/send";
import { registerPdfFonts } from "@/lib/pdf/fonts";
import { newShareKey, shareToken } from "@/lib/server/share-token";
import { ensureQuoteLink } from "@/services/quote-links";
import { getQuoteById } from "@/services/quotes";
import { getDocumentBranding, getSettings } from "@/services/settings";
import { createTxMock, testSettings } from "./helpers";

const mockSend = sendMail as jest.Mock;
const mockTransaction = db.transaction as jest.Mock;
const mockAuth = assertAuthenticated as jest.Mock;
const mockHeaders = headers as jest.Mock;
const mockSettings = getSettings as jest.Mock;
const mockQuote = getQuoteById as jest.Mock;

let ipCounter = 0;
let txMock: ReturnType<typeof createTxMock>;

function quoteRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    quotationNumber: "QT-20261009-001",
    status: "draft",
    issuedDate: "2026-10-09",
    validUntil: "2026-11-08",
    subtotal: 100_000,
    taxRate: 500,
    totalAmount: 105_000,
    customer: { companyName: "Buyer Co", email: "buyer@example.test" },
    items: [],
    events: [],
    ...overrides,
  };
}

function useTx(status: string) {
  txMock = createTxMock({ select: [[{ status }]] });
  mockTransaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(txMock.tx));
}

beforeEach(() => {
  ipCounter += 1;
  mockAuth.mockResolvedValue(SHARED_VIEWER);
  mockHeaders.mockResolvedValue(new Headers({ "x-forwarded-for": `10.0.0.${ipCounter}` }));
  mockSettings.mockResolvedValue(testSettings());
  (getDocumentBranding as jest.Mock).mockResolvedValue({
    company: testSettings().company,
    payment: null,
    logoSrc: "data:image/png;base64,AAAA",
    stampSrc: null,
    brandColor: "#1D4ED8",
    currency: "TWD",
    currencyLocale: "zh-TW",
    fractionDigits: 0,
    showAmountInWords: true,
    footerText: "",
    timezone: "Asia/Taipei",
  });
  mockQuote.mockResolvedValue(quoteRow());
  (renderToBuffer as jest.Mock).mockResolvedValue(Buffer.from("%PDF-1.7"));
  mockSend.mockResolvedValue({ ok: true, refused: [] });
  useTx("draft");
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

/** The message handed to the mail transport. */
const sent = () => mockSend.mock.calls[0][1];

describe("sendQuoteEmail", () => {
  it("returns UNAUTHORIZED first", async () => {
    mockAuth.mockRejectedValueOnce(new Error("UNAUTHENTICATED"));
    await expect(sendQuoteEmail({ id: 5 })).resolves.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it.each([
    [{ id: "5" }, "id", "invalidId"],
    [{ id: 5, to: "nope" }, "to", "invalidEmail"],
    [{ id: 5, to: 42 }, "to", "invalidEmail"],
    [{ id: 5, cc: "a@x.test" }, "cc", "invalidEmail"],
    [{ id: 5, cc: ["a@x.test", "bad"] }, "cc.1", "invalidEmail"],
    [{ id: 5, cc: ["a@x.tw", "b@x.tw", "c@x.tw", "d@x.tw", "e@x.tw", "f@x.tw"] }, "cc", "tooManyRecipients"],
    [{ id: 5, message: "x".repeat(2001) }, "message", "messageTooLong"],
    [{ id: 5, locale: "fr" }, "locale", "invalidLocale"],
    [{ id: 5, from: "expired" }, "from", "invalidStatus"],
  ])("validates %j", async (input, field, key) => {
    const res = await sendQuoteEmail(input);
    expect(res).toMatchObject({ success: false, code: "VALIDATION" });
    if (!res.success && res.code === "VALIDATION") expect(res.fieldErrors[field]).toContain(key);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("returns MAIL_DISABLED when mail is not set up", async () => {
    mockSettings.mockResolvedValue(
      testSettings({ mail: { ...testSettings().mail, enabled: false, transport: "none", apiKey: "" } })
    );
    await expect(sendQuoteEmail({ id: 5 })).resolves.toMatchObject({ code: "MAIL_DISABLED" });
    expect(mockQuote).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND for an unknown quote", async () => {
    mockQuote.mockResolvedValue(null);
    await expect(sendQuoteEmail({ id: 5 })).resolves.toMatchObject({ code: "NOT_FOUND" });
  });

  it("returns NO_RECIPIENT when neither `to` nor the customer email is set", async () => {
    mockQuote.mockResolvedValue(quoteRow({ customer: { companyName: "Buyer", email: null } }));
    await expect(sendQuoteEmail({ id: 5 })).resolves.toMatchObject({ code: "NO_RECIPIENT" });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("loads everything from the DB and ignores client-supplied quote data", async () => {
    const res = await sendQuoteEmail({
      id: 5,
      customer: { email: "attacker@evil.test" },
      quotationNumber: "FAKE",
      totalAmount: 1,
    });
    expect(res).toEqual({ success: true, refused: [] });
    expect(mockQuote).toHaveBeenCalledWith(5);
    expect(sent().to).toEqual(["buyer@example.test"]);
    expect(sent().subject).toContain("QT-20261009-001");
  });

  it("builds a safe, localised message with the PDF attached", async () => {
    mockSettings.mockResolvedValue(
      testSettings({ mail: { ...testSettings().mail, ccEmails: ["boss@acme.test", "Buyer@Example.test"] } })
    );
    await sendQuoteEmail({
      id: 5,
      cc: ["boss@acme.test", "pm@acme.test"],
      message: "Hi <b>there</b>\nSee attached & thanks",
    });

    const message = sent();
    expect(message.to).toEqual(["buyer@example.test"]);
    expect(message.cc).toEqual(["boss@acme.test", "pm@acme.test"]);
    expect(message.replyTo).toBe("office@acme.test");
    // default language follows the money locale (zh-TW) and uses the local name
    expect(message.subject).toBe("報價單 QT-20261009-001 — 艾克米有限公司");
    expect(message.attachments).toEqual([
      {
        filename: "報價單-QT-20261009-001.pdf",
        content: expect.any(Uint8Array),
        contentType: "application/pdf",
      },
    ]);
    expect(Buffer.from(message.attachments[0].content).toString()).toBe("%PDF-1.7");
    expect(message.html).toContain("Hi &lt;b&gt;there&lt;/b&gt;<br>See attached &amp; thanks");
    expect(message.html).not.toContain("<b>there</b>");
    expect(message.text).toContain("Hi <b>there</b>\nSee attached & thanks");
    expect(registerPdfFonts).toHaveBeenCalled();
  });

  it("honours `to`, `locale` and the configured reply-to", async () => {
    mockSettings.mockResolvedValue(
      testSettings({ mail: { ...testSettings().mail, replyTo: "sales@acme.test" } })
    );
    await sendQuoteEmail({ id: 5, to: " other@example.test ", locale: "en" });
    expect(sent()).toMatchObject({
      to: ["other@example.test"],
      replyTo: "sales@acme.test",
      subject: "Quotation QT-20261009-001 from Acme Ltd",
    });
  });

  it("marks a draft as sent and records emailed + status_changed events", async () => {
    await expect(sendQuoteEmail({ id: 5 })).resolves.toEqual({ success: true, refused: [] });
    expect(txMock.argsOf("update", "set")).toContainEqual({
      status: "sent",
      sentAt: expect.any(Date),
      decidedAt: null,
      updatedAt: expect.any(Date),
    });
    expect(txMock.argsOf("insert", "values")).toEqual([
      { quoteId: 5, type: "emailed", data: { to: "buyer@example.test", cc: [] }, userId: null, actorName: null },
      { quoteId: 5, type: "status_changed", data: { from: "draft", to: "sent" }, userId: null, actorName: null },
    ]);
    expect(revalidatePath).toHaveBeenCalledWith("/[locale]", "layout");
  });

  it("says which copies the mail server refused, and does not log those as sent", async () => {
    mockSend.mockResolvedValue({ ok: true, refused: ["typo@acme.test"] });
    await expect(sendQuoteEmail({ id: 5, cc: ["boss@acme.test", "typo@acme.test"] })).resolves.toEqual({
      success: true,
      refused: ["typo@acme.test"],
    });
    expect(txMock.argsOf("insert", "values")[0]).toMatchObject({ data: { cc: ["boss@acme.test"] } });
  });

  it("does not downgrade an accepted quote when re-sending", async () => {
    useTx("accepted");
    await sendQuoteEmail({ id: 5 });
    expect(txMock.argsOf("update", "set")).toEqual([{ sentAt: expect.any(Date), updatedAt: expect.any(Date) }]);
    expect(txMock.argsOf("insert", "values")).toHaveLength(1);
  });

  it("sends nothing from a page that does not know yet what the customer decided", async () => {
    mockQuote.mockResolvedValue(quoteRow({ status: "rejected" }));
    await expect(sendQuoteEmail({ id: 5, from: "sent" })).resolves.toMatchObject({ success: false, code: "CONFLICT" });
    expect(mockSend).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith("/[locale]", "layout");
    // Now it does.
    await expect(sendQuoteEmail({ id: 5, from: "rejected" })).resolves.toMatchObject({ success: true });
  });

  it("leaves an answer alone that came while the message was on its way", async () => {
    mockQuote.mockResolvedValue(quoteRow({ status: "sent" }));
    useTx("rejected");
    await expect(sendQuoteEmail({ id: 5, from: "sent" })).resolves.toEqual({ success: true, refused: [] });
    expect(txMock.argsOf("update", "set")).toEqual([{ sentAt: expect.any(Date), updatedAt: expect.any(Date) }]);
    expect(txMock.argsOf("insert", "values")).toMatchObject([{ type: "emailed" }]);
  });

  it("puts a declined quote back on offer: what the customer answered no longer stands", async () => {
    mockQuote.mockResolvedValue(quoteRow({ status: "rejected" }));
    useTx("rejected");
    await expect(sendQuoteEmail({ id: 5 })).resolves.toEqual({ success: true, refused: [] });
    const [, quote, answers] = txMock.argsOf("update", "set") as Record<string, unknown>[];
    expect(quote).toMatchObject({ status: "sent", decidedAt: null });
    expect(answers).toEqual({ withdrawnAt: expect.any(Date) });
    expect(txMock.argsOf("insert", "values")).toMatchObject([
      { type: "emailed" },
      { type: "status_changed", data: { from: "rejected", to: "sent" } },
    ]);
  });

  describe("with a link to the customer's page", () => {
    const ORIGINAL_ENV = { ...process.env };
    const key = newShareKey();
    const publicUrl = (value: string) =>
      mockSettings.mockResolvedValue(testSettings({ quote: { ...testSettings().quote, publicUrl: value } }));

    beforeEach(() => {
      process.env.AUTH_SECRET = "0123456789abcdef0123456789abcdef";
      (authMode as jest.Mock).mockResolvedValue("password");
      (ensureQuoteLink as jest.Mock).mockResolvedValue(key);
      mockHeaders.mockResolvedValue(new Headers({ "x-forwarded-for": `10.0.1.${ipCounter}`, host: "nas.local:3000" }));
      publicUrl("https://quote.example.com");
    });
    afterAll(() => {
      process.env = ORIGINAL_ENV;
    });

    it("adds a button in the email's language", async () => {
      await expect(sendQuoteEmail({ id: 5, link: true, locale: "zh-TW" })).resolves.toEqual({ success: true, refused: [] });
      const url = `https://quote.example.com/zh-TW/q/${shareToken(key)}`;
      expect(sent().html).toContain(`href="${url}"`);
      expect(sent().text).toContain(url);
      // The draft becomes sent once the message is out, not before.
      expect(ensureQuoteLink).toHaveBeenCalledWith(SHARED_VIEWER, 5, { markSent: false, origin: "http://nas.local:3000" });
    });

    it.each([
      ["nobody asked for it", () => {}, false],
      ["only the own network could open it", () => publicUrl(""), true],
      ["anybody can open the app", () => (authMode as jest.Mock).mockResolvedValue("off"), true],
    ])("leaves it out when %s", async (_name, arrange, link) => {
      arrange();
      await expect(sendQuoteEmail({ id: 5, link })).resolves.toEqual({ success: true, refused: [] });
      expect(ensureQuoteLink).not.toHaveBeenCalled();
      expect(sent().html).not.toContain("/q/");
    });
  });

  it("says why the mail server refused the message, without its raw reply", async () => {
    mockSend.mockResolvedValue({ ok: false, reason: "auth", detail: "535 API key is invalid" });
    const res = await sendQuoteEmail({ id: 5 });
    expect(res).toMatchObject({ success: false, code: "SEND_FAILED", reason: "auth" });
    expect(JSON.stringify(res)).not.toContain("API key");
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it("maps a thrown error (e.g. PDF rendering) to INTERNAL", async () => {
    (renderToBuffer as jest.Mock).mockRejectedValue(new Error("font missing"));
    await expect(sendQuoteEmail({ id: 5 })).resolves.toMatchObject({ success: false, code: "INTERNAL" });
  });

  it("still reports success when recording the send fails", async () => {
    mockTransaction.mockRejectedValue(new Error("db down"));
    await expect(sendQuoteEmail({ id: 5 })).resolves.toEqual({ success: true, refused: [] });
    expect(console.error).toHaveBeenCalled();
  });

  it("rate-limits to 20 sends per hour per IP", async () => {
    for (let i = 0; i < 20; i++) {
      await expect(sendQuoteEmail({ id: 5 })).resolves.toEqual({ success: true, refused: [] });
    }
    const res = await sendQuoteEmail({ id: 5 });
    expect(res).toMatchObject({ success: false, code: "RATE_LIMITED" });
    if (!res.success && res.code === "RATE_LIMITED") expect(res.retryAfterMs).toBeGreaterThan(0);
    expect(mockSend).toHaveBeenCalledTimes(20);

    // another client is unaffected
    mockHeaders.mockResolvedValue(new Headers({ "x-forwarded-for": "192.168.1.1" }));
    await expect(sendQuoteEmail({ id: 5 })).resolves.toEqual({ success: true, refused: [] });
  });
});

// X-Forwarded-For is client-controlled, so the per-address limit alone does
// not stop a session holder (or anyone, with sign-in off) from relaying spam.
describe("sendQuoteEmail: overall limit", () => {
  it("caps sends per process at 50 an hour, whatever address is claimed", async () => {
    let action!: typeof import("@/actions/send-email");
    jest.isolateModules(() => {
      action = jest.requireActual("@/actions/send-email");
    });
    let n = 0;
    mockHeaders.mockImplementation(async () => new Headers({ "x-forwarded-for": `172.20.${++n % 250}.${n}` }));
    for (let i = 0; i < 50; i++) {
      await expect(action.sendQuoteEmail({ id: 5 })).resolves.toEqual({ success: true, refused: [] });
    }
    const res = await action.sendQuoteEmail({ id: 5 });
    expect(res).toMatchObject({ success: false, code: "RATE_LIMITED" });
    if (!res.success && res.code === "RATE_LIMITED") expect(res.retryAfterMs).toBeGreaterThan(0);
    expect(mockSend).toHaveBeenCalledTimes(50);
  });

  it("does not charge the overall budget for sends refused per address", async () => {
    let action!: typeof import("@/actions/send-email");
    jest.isolateModules(() => {
      action = jest.requireActual("@/actions/send-email");
    });
    mockHeaders.mockResolvedValue(new Headers({ "x-forwarded-for": "172.21.0.1" }));
    for (let i = 0; i < 20; i++) await action.sendQuoteEmail({ id: 5 });
    for (let i = 0; i < 40; i++) {
      await expect(action.sendQuoteEmail({ id: 5 })).resolves.toMatchObject({ code: "RATE_LIMITED" });
    }
    let n = 0;
    mockHeaders.mockImplementation(async () => new Headers({ "x-forwarded-for": `172.22.0.${++n}` }));
    for (let i = 0; i < 30; i++) {
      await expect(action.sendQuoteEmail({ id: 5 })).resolves.toEqual({ success: true, refused: [] });
    }
    await expect(action.sendQuoteEmail({ id: 5 })).resolves.toMatchObject({ code: "RATE_LIMITED" });
  });
});
