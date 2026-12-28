// Which currencies there are. Pure and client-safe; how their amounts are
// rounded and written is lib/money.

/** Offered in Settings, where any other code can be typed, and on every quote. */
export const COMMON_CURRENCIES = [
  "TWD",
  "USD",
  "EUR",
  "JPY",
  "CNY",
  "HKD",
  "MOP",
  "SGD",
  "GBP",
  "KRW",
  "AUD",
  "NZD",
  "CAD",
  "CHF",
  "MYR",
  "THB",
  "VND",
  "PHP",
  "IDR",
  "INR",
  "AED",
  "SAR",
  "TRY",
  "ZAR",
  "SEK",
  "NOK",
  "DKK",
  "PLN",
  "CZK",
  "BRL",
  "MXN",
] as const;

/** What people call them besides the ISO 4217 code. */
export const CURRENCY_NICKNAMES: Readonly<Record<string, string>> = { NTD: "TWD", RMB: "CNY" };

/** What a quote can be in: the configured currency, the one it has, then the common ones. */
export function currencyOptions(configured: string, current: string): string[] {
  return [...new Set([configured, current, ...COMMON_CURRENCIES])];
}

/** ISO 4217 code that this runtime's Intl can format. */
export function isSupportedCurrency(code: string): boolean {
  if (!/^[A-Z]{3}$/.test(code)) return false;
  try {
    // Intl.NumberFormat accepts any well-formed code ("ABC"), so prefer the list.
    if (typeof Intl.supportedValuesOf === "function") {
      return Intl.supportedValuesOf("currency").includes(code);
    }
    new Intl.NumberFormat("en", { style: "currency", currency: code });
    return true;
  } catch {
    return false;
  }
}

/** "TWD" → "New Taiwan Dollar" in the UI language (the code when unknown). */
export function currencyName(code: string, uiLocale: string): string {
  try {
    return new Intl.DisplayNames([uiLocale], { type: "currency" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** For inside a number field, so the shortest: "$" for US dollars too. */
export function currencySymbol(currency: string, currencyLocale: string): string {
  try {
    return (
      new Intl.NumberFormat(currencyLocale, { style: "currency", currency, currencyDisplay: "narrowSymbol" })
        .formatToParts(0)
        .find((part) => part.type === "currency")?.value ?? currency
    );
  } catch {
    return currency;
  }
}
