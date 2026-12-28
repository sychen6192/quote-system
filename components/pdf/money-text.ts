/**
 * A formatted number with only characters the PDF's font has. French groups
 * digits with a narrow space it lacks, and a few currency signs are missing:
 * "₹1,234.50" becomes "INR 1,234.50".
 */
export function pdfMoneyText(text: string, currency: string): string {
  return text
    .replace(/[₹₱₪฿]/g, `\u00a0${currency}\u00a0`)
    .replace(/[\u00a0\u202f]+/g, "\u00a0")
    .trim();
}
