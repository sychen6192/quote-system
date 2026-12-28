import {
  COMMON_CURRENCIES,
  currencyName,
  currencyOptions,
  isSupportedCurrency,
} from "@/lib/currencies";

describe("currencies", () => {
  it("offers only currencies that exist, each once", () => {
    expect(COMMON_CURRENCIES.filter((code) => !isSupportedCurrency(code))).toEqual([]);
    expect(new Set(COMMON_CURRENCIES).size).toBe(COMMON_CURRENCIES.length);
  });

  it("lists the configured one and the quote's own first, even when they are not common", () => {
    expect(currencyOptions("TWD", "TWD").slice(0, 2)).toEqual(["TWD", "USD"]);
    expect(currencyOptions("ISK", "USD").slice(0, 3)).toEqual(["ISK", "USD", "TWD"]);
    const options = currencyOptions("TWD", "BHD");
    expect(options.slice(0, 2)).toEqual(["TWD", "BHD"]);
    expect(new Set(options).size).toBe(options.length);
  });

  it.each([
    ["TWD", true],
    ["BHD", true],
    ["usd", false],
    ["ABC", false],
    ["US", false],
    ["", false],
    ["USD ", false],
  ])("isSupportedCurrency(%p) is %p", (code, expected) => {
    expect(isSupportedCurrency(code)).toBe(expected);
  });

  it("names them in the language of the page", () => {
    expect(currencyName("TWD", "zh-TW")).toBe("新台幣");
    expect(currencyName("USD", "en")).toBe("US Dollar");
    expect(currencyName("nope", "en")).toBe("nope");
  });
});
