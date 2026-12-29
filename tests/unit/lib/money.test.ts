import {
  calculateQuoteFinancials,
  currencyFractionDigits,
  currencyUnitStep,
  formatAmounts,
  formatMoney,
  formatPrice,
  lineAmount,
  minorUnitStep,
  quoteMoney,
  roundToStep,
  toBasisPoints,
  toCents,
  toDecimalString,
  toPercentage,
  withoutTax,
  type MoneyItem,
  type QuoteFinancialsOptions,
} from "@/lib/money";

describe("currencyFractionDigits", () => {
  it.each([
    ["TWD", 0],
    ["twd", 0],
    ["JPY", 0],
    ["KRW", 0],
    ["VND", 0],
    ["CLP", 0],
    ["ISK", 0],
    ["HUF", 0],
    ["UGX", 0],
    ["USD", 2],
    ["EUR", 2],
    ["BHD", 3],
    ["NOPE!", 2],
    ["", 2],
  ])("%s → %i", (currency, digits) => {
    expect(currencyFractionDigits(currency)).toBe(digits);
  });

  it("does not leave it to the browser where they disagree", () => {
    const { NumberFormat } = Intl;
    const asked: string[] = [];
    jest.spyOn(Intl, "NumberFormat").mockImplementation((locale, options) => {
      asked.push(options?.currency ?? "");
      return new NumberFormat(locale, options);
    });
    const zero = Intl.supportedValuesOf("currency").filter((currency) => currencyFractionDigits(currency) === 0);
    jest.restoreAllMocks();
    expect(zero).toContain("IDR");
    expect(asked.filter((currency) => zero.includes(currency))).toEqual([]);
  });
});

describe("toCents / basis points", () => {
  it.each([
    [0, 0],
    [1, 100],
    [10.5, 1050],
    [0.29, 29],
    [1.15, 115],
    [19.99, 1999],
    [1e12, 1e14],
    [NaN, 0],
    [Infinity, 0],
  ])("toCents(%p) = %p", (major, cents) => {
    expect(toCents(major)).toBe(cents);
  });

  it("never returns -0", () => {
    expect(Object.is(toCents(-0.001), -0)).toBe(false);
  });

  it("converts percent ↔ basis points", () => {
    expect(toBasisPoints(5)).toBe(500);
    expect(toBasisPoints(12.5)).toBe(1250);
    expect(toBasisPoints(0.01)).toBe(1);
    expect(toPercentage(500)).toBe(5);
    expect(toPercentage(1250)).toBe(12.5);
  });
});

describe("lineAmount", () => {
  it.each([
    [2, 10000, 20000],
    [1.5, 333, 500], // 499.5 rounds half up
    [0.333, 100, 33], // 33.3
    [0.1, 30, 3], // float 3.0000000000000004
    [3, 0, 0],
    [1e9, 1, 1e9],
  ])("lineAmount(%p, %p) = %p", (qty, price, amount) => {
    expect(lineAmount(qty, price)).toBe(amount);
  });

  // Exact half-cent products that binary floats land just below
  // (0.145 × 100 = 14.499999999999998).
  it.each([
    [0.145, 100, 15],
    [0.285, 100, 29],
    [0.29, 50, 15],
    [0.41, 150, 62],
    [0.565, 100, 57],
    [2.675, 100, 268],
    [1.005, 1000, 1005],
  ])("rounds the exact half-cent product half up: lineAmount(%p, %p) = %p", (qty, price, amount) => {
    expect(lineAmount(qty, price)).toBe(amount);
  });

  it("matches exact half-up rounding for every 3-decimal quantity", () => {
    for (let milli = 1; milli <= 20_000; milli++) {
      const quantity = Number((milli / 1000).toFixed(3));
      for (const price of [1, 7, 50, 99, 150, 333, 12_345]) {
        const exact = Math.floor((milli * price * 2 + 1000) / 2000);
        expect(lineAmount(quantity, price)).toBe(exact);
      }
    }
  });

  it("falls back to plain rounding for quantities with more decimals", () => {
    expect(lineAmount(0.3333, 300)).toBe(100); // 99.99
    expect(lineAmount(-1.5, 333)).toBe(-500);
  });
});

const item = (quantity: number, unitPrice: number, isTaxable?: boolean | null): MoneyItem => ({
  quantity,
  unitPrice,
  isTaxable,
});

describe("calculateQuoteFinancials", () => {
  const cases: {
    name: string;
    items: MoneyItem[];
    options: QuoteFinancialsOptions;
    expected: Partial<ReturnType<typeof calculateQuoteFinancials>>;
  }[] = [
    {
      name: "simple 5% tax",
      items: [item(2, 10000)],
      options: { taxRateBp: 500 },
      expected: { subtotal: 20000, taxableSubtotal: 20000, discount: 0, taxBase: 20000, tax: 1000, otherFees: 0, total: 21000 },
    },
    {
      name: "isTaxable null/undefined counts as taxable",
      items: [item(1, 1000, null), item(1, 1000)],
      options: { taxRateBp: 500 },
      expected: { taxableSubtotal: 2000, tax: 100, total: 2100 },
    },
    {
      name: "mixed taxable / untaxed",
      items: [item(1, 10000, true), item(1, 5000, false)],
      options: { taxRateBp: 500 },
      expected: { subtotal: 15000, taxableSubtotal: 10000, tax: 500, total: 15500 },
    },
    {
      name: "all untaxed",
      items: [item(3, 1000, false)],
      options: { taxRateBp: 500 },
      expected: { subtotal: 3000, taxableSubtotal: 0, taxBase: 0, tax: 0, total: 3000 },
    },
    {
      name: "zero subtotal with a discount and fees",
      items: [item(1, 0)],
      options: { taxRateBp: 500, discount: { type: "amount", value: 500 }, otherFees: 300 },
      expected: { subtotal: 0, discount: 0, taxBase: 0, tax: 0, otherFees: 300, total: 300 },
    },
    {
      name: "no items",
      items: [],
      options: { taxRateBp: 500 },
      expected: { subtotal: 0, tax: 0, total: 0 },
    },
    {
      name: "amount discount reduces the tax base",
      items: [item(1, 10000)],
      options: { taxRateBp: 500, discount: { type: "amount", value: 2000 } },
      expected: { discount: 2000, taxBase: 8000, tax: 400, total: 8400 },
    },
    {
      name: "percent discount (10%)",
      items: [item(1, 10000)],
      options: { taxRateBp: 500, discount: { type: "percent", value: 1000 } },
      expected: { discount: 1000, taxBase: 9000, tax: 450, total: 9450 },
    },
    {
      name: "percent discount rounds half up (12.5% of 333)",
      items: [item(1, 333)],
      options: { taxRateBp: 0, discount: { type: "percent", value: 1250 } },
      expected: { discount: 42, total: 291 },
    },
    {
      name: "discount above the subtotal is clamped",
      items: [item(1, 1000)],
      options: { taxRateBp: 500, discount: { type: "amount", value: 999999 } },
      expected: { discount: 1000, taxBase: 0, tax: 0, total: 0 },
    },
    {
      name: "percent discount above 100% is clamped",
      items: [item(1, 1000)],
      options: { taxRateBp: 500, discount: { type: "percent", value: 15000 } },
      expected: { discount: 1000, total: 0 },
    },
    {
      name: "negative discount is clamped to 0",
      items: [item(1, 1000)],
      options: { taxRateBp: 0, discount: { type: "amount", value: -500 } },
      expected: { discount: 0, total: 1000 },
    },
    {
      name: "discount is shared pro rata with untaxed lines",
      items: [item(1, 6000, true), item(1, 4000, false)],
      options: { taxRateBp: 1000, discount: { type: "amount", value: 1000 } },
      // taxable share of discount = 1000 × 6000 / 10000 = 600
      expected: { discount: 1000, taxBase: 5400, tax: 540, total: 9540 },
    },
    {
      name: "pro-rata share rounds half up",
      items: [item(1, 1, true), item(1, 1, false)],
      options: { taxRateBp: 0, discount: { type: "amount", value: 1 } },
      // 1 × 1 / 2 = 0.5 → 1
      expected: { taxBase: 0 },
    },
    {
      name: "tax rounds half up (5% of 10 cents = 0.5)",
      items: [item(1, 10)],
      options: { taxRateBp: 500 },
      expected: { tax: 1, total: 11 },
    },
    {
      name: "tax just below half rounds down (5% of 9 = 0.45)",
      items: [item(1, 9)],
      options: { taxRateBp: 500 },
      expected: { tax: 0, total: 9 },
    },
    {
      name: "other fees are added after tax and never taxed",
      items: [item(1, 10000)],
      options: { taxRateBp: 500, otherFees: 1500 },
      expected: { tax: 500, otherFees: 1500, total: 12000 },
    },
    {
      name: "fractional quantities round per line",
      items: [item(1.5, 333), item(0.333, 100)],
      options: { taxRateBp: 0 },
      expected: { subtotal: 533 },
    },
    {
      name: "100% tax rate",
      items: [item(1, 1234)],
      options: { taxRateBp: 10000 },
      expected: { tax: 1234, total: 2468 },
    },
    {
      name: "big numbers (1e12 cents) stay exact",
      items: [item(1, 1e12), item(3, 1e12, false)],
      options: { taxRateBp: 500, discount: { type: "percent", value: 333 }, otherFees: 99 },
      // discount = 4e12 × 3.33% = 133_200_000_000; taxable share = 33_300_000_000
      expected: {
        subtotal: 4e12,
        discount: 133_200_000_000,
        taxBase: 966_700_000_000,
        tax: 48_335_000_000,
        total: 4e12 - 133_200_000_000 + 48_335_000_000 + 99,
      },
    },
    {
      name: "huge amount × percent beyond 2^53 is still exact",
      items: [item(1, 9_007_199_254_740)],
      options: { taxRateBp: 0, discount: { type: "percent", value: 9999 } },
      // 9_007_199_254_740 × 9999 / 10000 = 9_006_298_534_814.526 → …815
      expected: { discount: 9_006_298_534_815 },
    },
    {
      name: "non-finite inputs count as zero",
      items: [item(NaN, 100), item(1, Infinity)],
      options: { taxRateBp: NaN, discount: { type: "amount", value: NaN }, otherFees: NaN },
      expected: { subtotal: 0, discount: 0, tax: 0, otherFees: 0, total: 0 },
    },
  ];

  it.each(cases)("$name", ({ items, options, expected }) => {
    expect(calculateQuoteFinancials(items, options)).toMatchObject(expected);
  });

  it("total always equals subtotal − discount + tax + otherFees", () => {
    for (const { items, options } of cases) {
      const f = calculateQuoteFinancials(items, options);
      expect(f.total).toBe(f.subtotal - f.discount + f.tax + f.otherFees);
      expect(Number.isInteger(f.total)).toBe(true);
    }
  });
});

describe("withoutTax", () => {
  it.each([
    [10500, 500, 10000],
    [12600, 500, 12000],
    [10000, 500, 9524],
    [1, 500, 1],
    [0, 500, 0],
    [-10500, 500, -10000],
    [10000, 0, 10000],
    [11900, 1900, 10000],
    [10888, 888, 10000],
  ])("%i cents with %i bp in them are %i", (cents, taxRateBp, expected) => {
    expect(withoutTax(cents, taxRateBp)).toBe(expected);
  });

  it("comes back to the price with tax when the tax is added again", () => {
    for (let cents = 0; cents <= 400_00; cents += 37) {
      const net = withoutTax(cents, 500);
      expect(Math.abs(Math.round(net * 1.05) - cents)).toBeLessThanOrEqual(1);
    }
    expect(withoutTax(999_999_999_99, 500)).toBe(952_380_952_37);
  });
});

describe("toDecimalString", () => {
  it.each([
    [123456, 2, "1234.56"],
    [123450, 2, "1234.50"],
    [5, 2, "0.05"],
    [123456, 0, "1235"],
    [123449, 0, "1234"],
    [50, 0, "1"],
    [-123456, 2, "-1234.56"],
    [-150, 0, "-2"],
    [123456, 3, "1234.560"],
    [123455, 1, "1234.6"],
    [0, 2, "0.00"],
    [1e14, 2, "1000000000000.00"],
  ])("toDecimalString(%p, %p) = %p", (cents, digits, text) => {
    expect(toDecimalString(cents, digits)).toBe(text);
  });
});

describe("formatMoney", () => {
  it("formats TWD with no decimals (rounded)", () => {
    expect(formatMoney(123456, { currency: "TWD", currencyLocale: "zh-TW" })).toBe("$1,235");
  });

  it("formats USD with cents by default", () => {
    expect(formatMoney(123456, { currency: "USD", currencyLocale: "en-US" })).toBe("$1,234.56");
    expect(formatMoney(1050, { currency: "USD", currencyLocale: "en-US" })).toBe("$10.50");
  });

  it("honours an explicit fractionDigits", () => {
    expect(
      formatMoney(123456, { currency: "USD", currencyLocale: "en-US", fractionDigits: 0 })
    ).toBe("$1,235");
    expect(
      formatMoney(123400, { currency: "TWD", currencyLocale: "zh-TW", fractionDigits: 2 })
    ).toBe("$1,234.00");
  });

  it("uses the money locale, not the UI locale", () => {
    expect(formatMoney(123456, { currency: "EUR", currencyLocale: "de-DE" })).toMatch(
      /^1\.234,56\s€$/
    );
  });

  it("falls back to plain text for an invalid currency", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(formatMoney(200000, { currency: "NOPE!", currencyLocale: "zh-TW" })).toBe(
      "NOPE! 2000.00"
    );
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("treats non-finite input as zero", () => {
    expect(formatMoney(NaN, { currency: "TWD", currencyLocale: "zh-TW" })).toBe("$0");
  });
});

describe("formatPrice", () => {
  const twd = { currency: "TWD", currencyLocale: "zh-TW", fractionDigits: 0 };
  const jpy = { currency: "JPY", currencyLocale: "ja-JP", fractionDigits: 0 };
  const usd = { currency: "USD", currencyLocale: "en-US", fractionDigits: 2 };

  it("shows the cents of a price that its currency is usually shown without", () => {
    expect(formatPrice(80050, twd)).toBe("$800.50");
    expect(formatPrice(1099, twd)).toBe("$10.99");
    expect(formatPrice(150, jpy)).toMatch(/1\.50$/);
  });

  it("shows whole prices like every other amount", () => {
    expect(formatPrice(120000, twd)).toBe("$1,200");
    expect(formatPrice(0, twd)).toBe("$0");
    expect(formatPrice(120000, usd)).toBe("$1,200.00");
    expect(formatPrice(80050, usd)).toBe("$800.50");
  });
});


// TWD/JPY/KRW are shown without decimals but stored in cents: every printed
// figure must be a whole unit, or the document stops adding up.
describe("minor-unit rounding", () => {
  it("maps fraction digits to cents per displayed unit", () => {
    expect(minorUnitStep(0)).toBe(100);
    expect(minorUnitStep(1)).toBe(10);
    expect(minorUnitStep(2)).toBe(1);
    expect(minorUnitStep(3)).toBe(1);
    expect(minorUnitStep(NaN)).toBe(1);
    expect(minorUnitStep(-1)).toBe(1);
  });

  it("rounds half away from zero to a multiple of the step", () => {
    expect(roundToStep(4950, 100)).toBe(5000);
    expect(roundToStep(4949, 100)).toBe(4900);
    expect(roundToStep(-4950, 100)).toBe(-5000);
    expect(roundToStep(1234, 10)).toBe(1230);
    expect(roundToStep(1235, 10)).toBe(1240);
    expect(roundToStep(1234, 1)).toBe(1234);
    expect(roundToStep(0, 100)).toBe(0);
    expect(Object.is(roundToStep(-49, 100), -0)).toBe(false);
    expect(roundToStep(99_999_999_999_950, 100)).toBe(100_000_000_000_000);
  });

  it("rounds a line amount when given a step", () => {
    expect(lineAmount(1.5, 33300)).toBe(49950);
    expect(lineAmount(1.5, 33300, 100)).toBe(50000);
    expect(lineAmount(1.5, 33300, 1)).toBe(49950);
  });

  it("NT$1,003 with 5 % off and 5 % tax foots: 1,003 − 50 + 48 = 1,001", () => {
    const f = calculateQuoteFinancials([{ quantity: 1, unitPrice: 100300 }], {
      taxRateBp: 500,
      discount: { type: "percent", value: 500 },
      minorUnitStep: 100,
    });
    expect(f).toMatchObject({ subtotal: 100300, discount: 5000, tax: 4800, total: 100100 });
  });

  it("makes line amounts add up to the subtotal (2 × 1.5 h × NT$333)", () => {
    const items = [
      { quantity: 1.5, unitPrice: 33300 },
      { quantity: 1.5, unitPrice: 33300 },
    ];
    const f = calculateQuoteFinancials(items, { taxRateBp: 0, minorUnitStep: 100 });
    expect(f.subtotal).toBe(100000);
    expect(f.total).toBe(100000);
  });

  it("rounds amount discounts and other fees too", () => {
    const f = calculateQuoteFinancials([{ quantity: 1, unitPrice: 100000 }], {
      taxRateBp: 0,
      discount: { type: "amount", value: 1050 },
      otherFees: 249,
      minorUnitStep: 100,
    });
    expect(f).toMatchObject({ discount: 1100, otherFees: 200, total: 99100 });
  });

  it("every whole-dollar price NT$1,000–2,999 with 5 %/5 % prints figures that foot", () => {
    const whole = (cents: number) => Number(toDecimalString(cents, 0));
    for (let price = 1000; price < 3000; price++) {
      const items = [
        { quantity: 1, unitPrice: price * 100 },
        { quantity: 1.5, unitPrice: 33300, isTaxable: price % 2 === 0 },
      ];
      const f = calculateQuoteFinancials(items, {
        taxRateBp: 500,
        discount: { type: "percent", value: 500 },
        otherFees: 1234,
        minorUnitStep: 100,
      });
      const lines = items.map((i) => lineAmount(i.quantity, i.unitPrice, 100));
      expect(lines.every((a) => a % 100 === 0)).toBe(true);
      expect(lines.reduce((a, b) => a + b, 0)).toBe(f.subtotal);
      for (const v of [f.subtotal, f.discount, f.tax, f.otherFees, f.total]) expect(v % 100).toBe(0);
      expect(whole(f.subtotal) - whole(f.discount) + whole(f.tax) + whole(f.otherFees)).toBe(whole(f.total));
    }
  });

  it("rounds to tenths for one-decimal currencies", () => {
    const f = calculateQuoteFinancials([{ quantity: 1, unitPrice: 1003 }], {
      taxRateBp: 500,
      discount: { type: "percent", value: 500 },
      minorUnitStep: 10,
    });
    for (const v of [f.subtotal, f.discount, f.tax, f.total]) expect(v % 10).toBe(0);
    expect(f.total).toBe(f.subtotal - f.discount + f.tax + f.otherFees);
  });

  it("changes nothing without a step (or with step 1)", () => {
    const items = [{ quantity: 1, unitPrice: 100300 }];
    const opts = { taxRateBp: 500, discount: { type: "percent" as const, value: 500 } };
    const plain = calculateQuoteFinancials(items, opts);
    expect(plain).toMatchObject({ subtotal: 100300, discount: 5015, tax: 4764, total: 100049 });
    expect(calculateQuoteFinancials(items, { ...opts, minorUnitStep: 1 })).toEqual(plain);
    expect(calculateQuoteFinancials(items, { ...opts, minorUnitStep: 7 })).toEqual(plain);
  });
});

describe("a quote's currency", () => {
  const TWD = { currency: "TWD", currencyLocale: "zh-TW", fractionDigits: 0 };

  it.each([null, undefined, "", "TWD"])("is the configured one for %p", (currency) => {
    expect(quoteMoney(currency, TWD)).toBe(TWD);
  });

  it("brings its own digits and keeps the configured number style", () => {
    expect(quoteMoney("USD", TWD)).toEqual({ currency: "USD", currencyLocale: "zh-TW", fractionDigits: 2 });
    expect(quoteMoney("JPY", TWD)).toEqual({ currency: "JPY", currencyLocale: "zh-TW", fractionDigits: 0 });
    expect(currencyUnitStep("USD")).toBe(1);
    expect(currencyUnitStep("JPY")).toBe(100);
  });

  it("amounts in several currencies stand side by side", () => {
    expect(formatAmounts([{ currency: "TWD", amount: 123456700 }], TWD)).toBe("$1,234,567");
    expect(
      formatAmounts([{ currency: "TWD", amount: 123456700 }, { currency: "USD", amount: 1230000 }], TWD)
    ).toBe("$1,234,567 + US$12,300.00");
    expect(formatAmounts([], TWD)).toBe("$0");
  });
});
