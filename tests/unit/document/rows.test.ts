import { documentMoney } from "@/components/quote-document/format";
import { metaRows, paymentRows, totalRows } from "@/components/quote-document/rows";
import { pdfDocumentLabels } from "@/lib/pdf/labels";
import { quoteViewFromForm } from "@/lib/quote-view";
import type { DocumentBranding } from "@/lib/settings/types";

const labels = pdfDocumentLabels("zh-TW");

function branding(overrides: Partial<DocumentBranding> = {}): DocumentBranding {
  return {
    company: { name: "Acme Ltd", nameLocal: "", address: "", vatNumber: "", email: "", phone: "", website: "", isDefault: false },
    payment: null,
    logoSrc: "/logo",
    stampSrc: null,
    brandColor: "#1D4ED8",
    currency: "TWD",
    currencyLocale: "zh-TW",
    fractionDigits: 0,
    showAmountInWords: true,
    footerText: "",
    timezone: "Asia/Taipei",
    ...overrides,
  };
}

const view = (overrides: Record<string, unknown> = {}) =>
  quoteViewFromForm(
    {
      issuedDate: "2026-10-09",
      validUntil: "2026-11-08",
      taxRate: 5,
      items: [{ productName: "設計", quantity: 1, unitPrice: 1000 }],
      ...overrides,
    },
    { today: "2026-10-09", currency: "TWD" }
  );

const pairs = (rows: { label: string; value: string }[]) => rows.map(({ label, value }) => [label, value]);

describe("metaRows", () => {
  const rows = (overrides?: Record<string, unknown>) =>
    pairs(metaRows(view(overrides), documentMoney(view(overrides), branding()), labels, "zh-TW"));

  it("leaves out what the quote does not say", () => {
    expect(rows()).toEqual([
      ["報價日期", "2026/10/09"],
      ["有效期限", "2026/11/08"],
      ["幣別", "TWD"],
    ]);
  });

  it("keeps one order for everything else", () => {
    const filled = rows({
      salesperson: "陳志明",
      paymentMethod: "月結 30 天",
      shippingMethod: "宅配",
      shippingDate: "2026-10-20",
    });
    expect(filled.map(([, value]) => value)).toEqual([
      "2026/10/09",
      "2026/11/08",
      "陳志明",
      "月結 30 天",
      "宅配",
      "2026/10/20",
      "TWD",
    ]);
  });
});

describe("paymentRows", () => {
  it("lists only the details that are filled in", () => {
    expect(paymentRows(null, labels)).toEqual([]);
    const payment = { bankName: "台灣銀行", bankCode: " ", accountName: "", accountNumber: "1234" };
    expect(paymentRows(payment, labels).map((row) => row.field)).toEqual(["bankName", "accountNumber"]);
  });
});

describe("totalRows", () => {
  const rows = (overrides: Record<string, unknown>, options?: { minus?: string }) =>
    pairs(totalRows(view(overrides), documentMoney(view(overrides), branding()), labels, "zh-TW", options));

  it("has the subtotal and the tax at least", () => {
    expect(rows({})).toEqual([
      ["小計", "1,000"],
      ["營業稅（5%）", "50"],
    ]);
  });

  it("adds a discount and other fees when there are any", () => {
    expect(rows({ discountType: "percent", discountValue: 10, otherFees: 200 })).toEqual([
      ["小計", "1,000"],
      ["折扣（10%）", "−100"],
      ["營業稅（5%）", "45"],
      ["其他費用", "200"],
    ]);
    expect(rows({ discountType: "amount", discountValue: 100 }, { minus: "-" })[1]).toEqual(["折扣", "-100"]);
  });
});
