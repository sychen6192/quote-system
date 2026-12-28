jest.mock("@/services/settings", () => ({ getSettings: jest.fn(), getDocumentBranding: jest.fn() }));
jest.mock("@/services/quote-links", () => ({ linkCreator: jest.fn() }));
jest.mock("@/lib/email/send", () => ({ sendMail: jest.fn() }));
jest.mock("@/lib/pdf/quote-pdf", () => ({ renderQuotePdf: jest.fn() }));

import { sendMail } from "@/lib/email/send";
import { renderQuotePdf } from "@/lib/pdf/quote-pdf";
import type { EffectiveSettings } from "@/lib/settings/types";
import { notifyOfAnswer } from "@/services/answer-mail";
import { linkCreator, type SharedQuote } from "@/services/quote-links";
import { getDocumentBranding, getSettings } from "@/services/settings";
import { testSettings } from "../actions/helpers";

const mockSend = sendMail as jest.Mock;
const mockSettings = getSettings as jest.Mock;
const mockCreator = linkCreator as jest.Mock;

function quote(answer: Record<string, unknown> | null): SharedQuote {
  return {
    id: 5,
    quotationNumber: "QT-1",
    status: "accepted",
    issuedDate: "2026-10-09",
    validUntil: "2026-11-08",
    subtotal: 100_000,
    taxRate: 500,
    totalAmount: 105_000,
    customer: { companyName: "宏達電子" },
    items: [],
    answers: answer
      ? [{ decision: "accepted", name: "林佳蓉", comment: null, signature: null, createdAt: new Date(), ...answer }]
      : [],
  } as unknown as SharedQuote;
}

function settings(mail: Partial<EffectiveSettings["mail"]> = {}, companyEmail = "") {
  const base = testSettings();
  return testSettings({ mail: { ...base.mail, ...mail }, company: { ...base.company, email: companyEmail } });
}

beforeEach(() => {
  mockSettings.mockResolvedValue(settings());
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
  mockCreator.mockResolvedValue({ email: "alice@acme.test", origin: "http://nas.local:3000" });
  mockSend.mockResolvedValue({ ok: true });
  (renderQuotePdf as jest.Mock).mockResolvedValue(new Uint8Array([1]));
  jest.spyOn(console, "error").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const message = () => mockSend.mock.calls[0][1];

describe("notifyOfAnswer", () => {
  it("sends whoever made the link the signed PDF and the way back to the quote", async () => {
    await notifyOfAnswer(quote({}));
    expect(message()).toMatchObject({
      to: ["alice@acme.test"],
      subject: "宏達電子 已接受報價單 QT-1",
      attachments: [{ filename: "報價單-QT-1.pdf", contentType: "application/pdf" }],
    });
    expect(message().text).toContain("http://nas.local:3000/zh-TW/quotes/5");
  });

  it("attaches nothing to a refusal", async () => {
    await notifyOfAnswer(quote({ decision: "declined", name: null, comment: "太貴了" }));
    expect(message().attachments).toEqual([]);
    expect(message().text).toContain("太貴了");
    expect(renderQuotePdf).not.toHaveBeenCalled();
  });

  it.each([
    ["the reply-to address", settings({ replyTo: "sales@acme.test" }, "office@acme.test"), "sales@acme.test"],
    ["the company's address", settings({}, "office@acme.test"), "office@acme.test"],
    ["the mailbox it sends from", settings({ transport: "smtp", senderEmail: "me@acme.test" }), "me@acme.test"],
  ])("falls back to %s", async (_name, effective, to) => {
    mockCreator.mockResolvedValue({ email: null, origin: null });
    mockSettings.mockResolvedValue(effective);
    await notifyOfAnswer(quote({}));
    expect(message().to).toEqual([to]);
    expect(message().text).not.toContain("/quotes/5");
  });

  it("does not write to a sender address that need not be a mailbox", async () => {
    mockCreator.mockResolvedValue({ email: null, origin: null });
    await notifyOfAnswer(quote({}));
    expect(mockSend).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalled();
  });

  it("keeps quiet without mail settings or an answer", async () => {
    await notifyOfAnswer(quote(null));
    mockSettings.mockResolvedValue(settings({ enabled: false }));
    await notifyOfAnswer(quote({}));
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("only logs a failure: the answer is already saved", async () => {
    mockSend.mockResolvedValue({ ok: false, reason: "auth", detail: "535" });
    await expect(notifyOfAnswer(quote({}))).resolves.toBeUndefined();
    mockCreator.mockRejectedValue(new Error("db down"));
    await expect(notifyOfAnswer(quote({}))).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledTimes(2);
  });
});
