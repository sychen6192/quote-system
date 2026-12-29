import { LONG_RUN_CHARS, PDF_LINE_BREAKS, pdfTextParts } from "@/lib/pdf/line-break";

// How react-pdf uses them is tested in quote-layout.test.ts.
const strings = (piece: string) => pdfTextParts(piece).map((part) => part.string);

describe("pdfTextParts", () => {
  it.each<[string, string[]]>([
    // Latin words are never hyphenated…
    ["quotation", ["quotation"]],
    ["internationalization", ["internationalization"]],
    ["sales@example.com", ["sales@example.com"]],
    ["QT-20261009-001", ["QT-20261009-001"]],
    ["0123-456-789", ["0123-456-789"]],
    ["1/2", ["1/2"]],
    // …but may break after an existing hyphen or slash before a letter.
    ["Wi-Fi", ["Wi-", "Fi"]],
    ["https://acme.test/path", ["https://", "acme.test/", "path"]],
    // CJK breaks between any two characters.
    ["報價單", ["報", "價", "單"]],
    ["견적서", ["견", "적", "서"]],
    // Closing punctuation stays on the line, opening punctuation with what follows.
    ["天，逾期。", ["天，", "逾", "期。"]],
    ["「付款」", ["「付", "款」"]],
    ["“付款”", ["“付", "款”"]],
    ["(含稅)", ["(含", "稅)"]],
    ["含稅/未稅", ["含", "稅/", "未", "稅"]],
    // Mixed runs: breaks between scripts, Latin runs stay whole.
    ["帳號0123-456-789，", ["帳", "號", "0123-456-789，"]],
    ["月結30天", ["月", "結", "30", "天"]],
    // Kana / prolonged sound mark never starts a line.
    ["データー", ["デー", "ター"]],
    // Astral-plane ideographs are single characters.
    ["𠀀𠀁", ["𠀀", "𠀁"]],
    ["", []],
  ])("%p → %p", (piece, expected) => {
    expect(strings(piece)).toEqual(expected);
  });

  it.each([
    "本報價單有效期限為三十天，逾期請重新詢價。",
    "請匯款至Acme帳號0123-456-789（註明QT-20261009-001）",
    "Extraordinarily-long-hyphenated-compound",
    "混合English與中文、全形：標點！",
    "見https://example.test/a0123456789b0123456789c0123456789",
  ])("joins back to the original text, without a hyphen inside: %p", (piece) => {
    const parts = pdfTextParts(piece);
    expect(parts.map((part) => part.string).join("")).toBe(piece);
    expect(parts.slice(0, -1).every((part) => part.hyphen === null)).toBe(true);
  });

  // react-pdf calls again for what follows, in another script or font: 10|mm, k|Ω, T|恤, Kova|č, （|PoE.
  it.each(["厚度10", "k", "T", "Kova", "LED", "μ", "型號（", "NT$"])("ends no line after %p", (piece) => {
    expect(pdfTextParts(piece).pop()?.hyphen).toBe("-");
    expect(PDF_LINE_BREAKS.hyphenationPenalty).toBeGreaterThanOrEqual(10_000);
  });

  it.each(["個月。", "port）", "(24U)", "100%", "安裝", "台/", "Inc.,"])("may end a line after %p", (piece) => {
    expect(pdfTextParts(piece).pop()?.hyphen).toBeNull();
  });
});

// A SKU, hash or URL wider than its box must still wrap, in every PDF text
// (the callback is registered globally), not run over the next column.
describe("pdfTextParts: long Latin runs", () => {
  it("keeps runs up to LONG_RUN_CHARS whole", () => {
    const run = "A".repeat(LONG_RUN_CHARS);
    expect(strings(run)).toEqual([run]);
  });

  it("lets a longer run break between any two characters", () => {
    const sku = "SKU0123456789ABCDEFGHIJKLMNOP";
    expect(strings(sku)).toEqual(Array.from(sku));
  });

  it("keeps closing punctuation with the character before it", () => {
    expect(strings("0123456789abcdef0123456789abcdef).").pop()).toBe("f).");
  });

  it("splits a long run inside mixed CJK text and long URL segments", () => {
    const parts = strings("見https://example.test/a0123456789b0123456789c0123456789");
    expect(Math.max(...parts.map((part) => part.length))).toBeLessThanOrEqual(LONG_RUN_CHARS);
  });

  it.each([".", "…", "%"])("breaks a run of %p, which has no place for it by the rules", (char) => {
    const run = char.repeat(LONG_RUN_CHARS + 6);
    expect(strings(run)).toEqual(Array.from(run));
  });
});
