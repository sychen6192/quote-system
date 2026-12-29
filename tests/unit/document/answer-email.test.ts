import { answerEmail } from "@/components/emails/answer-email";
import { quoteViewFromForm } from "@/lib/quote-view";
import type { DocumentBranding } from "@/lib/settings/types";

const branding: DocumentBranding = {
  company: { name: "Acme Ltd", nameLocal: "艾克米有限公司", address: "", vatNumber: "", email: "office@acme.test", phone: "", website: "", isDefault: false },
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
};

const view = (companyName = "宏達電子") =>
  quoteViewFromForm(
    {
      companyName,
      title: "官網改版",
      issuedDate: "2026-10-09",
      validUntil: "2026-11-08",
      taxRate: 5,
      items: [{ productName: "設計", quantity: 1, unitPrice: 1000 }],
    },
    { today: "2026-10-09", currency: "TWD", quotationNumber: "QT-1" }
  );

const LINK = "https://quote.example.com/zh-TW/quotes/5";
const accepted = { decision: "accepted" as const, name: "林佳蓉", comment: null };

describe("answerEmail", () => {
  it("says who accepted what, for how much, and links to it", () => {
    const { subject, html, text } = answerEmail({ view: view(), answer: accepted, branding, link: LINK, lang: "zh-TW" });
    expect(subject).toBe("宏達電子 已接受報價單 QT-1");
    for (const part of [html, text]) {
      expect(part).toContain("林佳蓉");
      expect(part).toContain("官網改版");
      expect(part).toContain("$1,050");
      expect(part).toContain(LINK);
    }
  });

  it("passes on why a quote was declined, as text", () => {
    const answer = { decision: "declined" as const, name: null, comment: "太貴了\n<script>alert(1)</script>" };
    const { subject, html, text } = answerEmail({ view: view("Acme"), answer, branding, link: null, lang: "en" });
    expect(subject).toBe("Acme declined quotation QT-1");
    expect(text).toContain("太貴了\n<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    // without an address there is no button to a page nobody can open
    expect(html).not.toContain("href=\"null");
    expect(text).not.toContain("null");
  });

  it("keeps the subject on one line whatever the customer is called", () => {
    const { subject } = answerEmail({ view: view("A\r\nBcc: x@y.z"), answer: accepted, branding, link: null, lang: "en" });
    expect(subject).not.toMatch(/[\r\n]/);
  });
});
