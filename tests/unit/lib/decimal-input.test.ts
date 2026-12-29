import { lenientNumber, normalizeDecimalInput, toNumberOrNaN } from "@/lib/decimal-input";

describe("normalizeDecimalInput", () => {
  it.each([
    ["１２３", "123"],
    ["１２．５", "12.5"],
    ["1,234,567.50", "1234567.50"],
    ["1，234", "1234"],
    ["1,5", "1.5"],
    [" 42 ", "42"],
    ["－3", "-3"],
    ["abc", "abc"],
    ["", ""],
  ])("%p → %p", (input, expected) => {
    expect(normalizeDecimalInput(input)).toBe(expected);
  });
});

describe("toNumberOrNaN / lenientNumber", () => {
  it("parses numbers and IME input", () => {
    expect(toNumberOrNaN(2.5)).toBe(2.5);
    expect(toNumberOrNaN("２.５")).toBe(2.5);
    expect(toNumberOrNaN("1,200")).toBe(1200);
  });
  it("is NaN for empty or junk, which lenientNumber turns into 0", () => {
    expect(toNumberOrNaN("")).toBeNaN();
    expect(toNumberOrNaN(undefined)).toBeNaN();
    expect(toNumberOrNaN("abc")).toBeNaN();
    expect(lenientNumber("abc")).toBe(0);
    expect(lenientNumber(null)).toBe(0);
  });
});
