import { execFileSync } from "node:child_process";
import * as path from "node:path";
import type { QuotePDFDocumentProps } from "@/components/pdf/QuotePDFDocument";
import { pdfDocumentLabels } from "@/lib/pdf/labels";
import { quoteViewFromForm } from "@/lib/quote-view";
import type { DocumentBranding } from "@/lib/settings/types";

// What the real react-pdf makes of a quote: its updates have changed how lines
// break before, and nothing else here would notice.

type LaidOutText = { lines: { text: string; width: number; fonts: string[] }[]; left: number; width: number };
type Form = Parameters<typeof quoteViewFromForm>[0];

const branding: DocumentBranding = {
  company: { name: "Acme Ltd", nameLocal: "", address: "", vatNumber: "", email: "", phone: "", website: "", isDefault: false },
  payment: null,
  logoSrc: "",
  stampSrc: null,
  brandColor: "#1D4ED8",
  currency: "TWD",
  currencyLocale: "zh-TW",
  fractionDigits: 0,
  showAmountInWords: false,
  footerText: "",
  timezone: "Asia/Taipei",
};

function layOut(form: Partial<Form>, own: Partial<DocumentBranding> = {}): LaidOutText[] {
  const view = quoteViewFromForm(
    { companyName: "宏達電子", issuedDate: "2026-10-09", validUntil: "2026-11-08", taxRate: 5, items: [], ...form },
    { today: "2026-10-09", currency: "TWD", quotationNumber: "QT-20261009-001" }
  );
  const props: QuotePDFDocumentProps = { view, branding: { ...branding, ...own }, labels: pdfDocumentLabels("en"), lang: "en" };
  const script = path.join(__dirname, "fixtures/quote-layout.mjs");
  return JSON.parse(execFileSync(process.execPath, [script], { input: JSON.stringify(props), encoding: "utf8", maxBuffer: 1 << 24 }));
}

const withoutSpaces = (text: string) => text.replace(/\s/g, "");
const joined = ({ lines }: LaidOutText) => withoutSpaces(lines.map(({ text }) => text).join(""));

const PAGE_RIGHT = 595.28 - 42;
/** Texts with a line wider than their box, or that reach into the page's margin. */
const tooWide = (texts: LaidOutText[]) =>
  texts
    .filter(({ lines, left, width }) => left + width > PAGE_RIGHT + 0.5 || lines.some((line) => line.width > width + 0.5))
    .map(({ lines }) => lines.map(({ text }) => text).join(" / "));

describe("the quote as laid out by react-pdf", () => {
  // Each text 60 times, a little further on, so that a line ends at every place.
  const layOutShifted = (text: string) => {
    const sources = Array.from({ length: 60 }, (_, shift) => `${"i".repeat(shift + 1)} ${text}`);
    // As descriptions: unlike notes, a row stays on one page.
    const texts = layOut({
      items: sources.map((description) => ({ productName: "x", description, unit: "", quantity: 1, unitPrice: 1, isTaxable: true })),
    });
    expect(tooWide(texts)).toEqual([]);
    return sources.map((source) => {
      const laidOut = texts.find((candidate) => joined(candidate) === withoutSpaces(source));
      if (!laidOut) throw new Error(`not as written: ${source}`);
      return { source, lines: laidOut.lines.map(({ text: line }) => line.trim()) };
    });
  };

  it.each([
    "Rack（24U）×2、Switch（48 port）×3、AP（Wi-Fi 6E）×12，附SFP+模組（10G）×8與Cat.6A網路線",
    "Installation of the wireless network（including the PoE switch）×2 and the 24-port patch panel（Cat.6A）×4",
    "Stainless steel plates厚度10mm, resistance電阻10kΩ and capacitance電容20μF including installation安裝",
    "Kovač International d.o.o. and Łódź Manufacturing Şirketi supplied components零組件 for transformers變壓器",
  ])("adds no hyphen and cuts no word or number, wherever a line ends: %s", (text) => {
    for (const { source, lines } of layOutShifted(text)) {
      let end = 0;
      for (const line of lines.slice(0, -1)) {
        end = source.indexOf(line, end) + line.length;
        const pair = `${source[end - 1]}|${source[end]}`;
        expect(pair).not.toMatch(/[（(]\||\|[，。、；）)]/);
        expect(pair).not.toMatch(/[\p{Script=Latin}\p{Script=Greek}\d]\|[\p{Script=Latin}\p{Script=Greek}\d]/u);
      }
    }
  });

  it("breaks what is longer than a line, and still adds no hyphen", () => {
    layOutShifted("規格書https://example.test/very/long/path/without/any/spaces/2026-final-v3.pdf請一併確認，料號SKU0123456789ABCDEFGHIJKLMNOPQRSTUV");
  });

  it("wraps long texts beside a label, a title or a page number in their own box", () => {
    const name = "Taiwan International Advanced Engineering Consultants & Construction Company Limited";
    const texts = layOut(
      {
        title: "臺北市大安區復興南路旗艦門市室內裝修工程（含水電、空調、消防與弱電）第二期追加工程報價，依現場會勘紀錄修訂",
        contactPerson: name,
        email: "purchasing.department@international-engineering.example",
        phone: "+886 2 2345 6789 ext. 1234",
        items: [{ productName: name, description: name, unit: "式", quantity: 1, unitPrice: 1000, isTaxable: false }],
      },
      {
        company: { ...branding.company, name, address: `${name}, ${name}`, email: "a@example.test", website: "https://international-engineering.example" },
        payment: {
          bankName: "國泰世華商業銀行 忠孝敦化分行（國際金融業務分行）",
          bankCode: "013",
          accountName: "臺灣國際先進工程顧問暨營造股份有限公司",
          accountNumber: "0174-940-012345-6789（新臺幣帳戶）",
        },
        footerText: name,
      }
    );
    expect(tooWide(texts)).toEqual([]);
  });

  it.each([
    ["he-IL", "-1,000.00", "1,234.50₪"],
    ["fr-FR", "-1000,00", "1234,50₪"],
    ["en-IN", "-1,000.00", "₹1,234.50"],
  ])("prints amounts as written in %s", (currencyLocale, credit, total) => {
    const currency = currencyLocale === "en-IN" ? "INR" : "ILS";
    const items = [2234.5, -1000].map((unitPrice) => ({ productName: "x", description: "", unit: "", quantity: 1, unitPrice, isTaxable: false }));
    const texts = layOut({ currency, items }, { currency, currencyLocale, fractionDigits: 2 });
    expect(texts.map(joined)).toEqual(expect.arrayContaining([credit, total]));
  });

  it("prints names in other languages and signs, and marks what it has no letters for", () => {
    const written = ["深圳市华为技术有限公司", "株式会社 山﨑対応図面", "(주)한국전자", "Kovač & Łukasz Şişecam", "Ελλάδα Україна", "☑ 含安裝 ☐ ⌀20 ฿"];
    const texts = layOut({ companyName: "บริษัท ABC", title: written.join("／"), notes: written.join("\n") });
    expect(texts.map(joined)).toEqual(expect.arrayContaining([...written, written.join("／")].map(withoutSpaces)));
    expect(texts.map(joined)).toContain("������ABC");
    // Helvetica would print other letters.
    expect(texts.flatMap(({ lines }) => lines.flatMap(({ fonts }) => fonts)).filter((font) => /Helvetica/.test(font))).toEqual([]);
  });
});
