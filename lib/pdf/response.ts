// A quote as a PDF download, for people who sign in and for its customer.
import "server-only";
import { NextResponse } from "next/server";
import type { AppLocale } from "@/i18n/locales";
import { todayInTimeZone } from "@/lib/dates";
import { getDocumentBranding, getSettings } from "@/services/settings";
import { getCachedPdf, pdfCacheKey, setCachedPdf } from "./cache";
import { localizedPdfDisposition } from "./labels";
import { renderQuotePdf, type QuoteForPdf } from "./quote-pdf";

/** The file, rendered or from the cache. */
export async function quotePdfResponse(
  quote: QuoteForPdf,
  { lang, download }: { lang: AppLocale; download: boolean }
): Promise<NextResponse> {
  const settings = await getSettings();
  const today = todayInTimeZone(settings.region.timezone);
  // Legacy rows may lack updated_at; without it an edit could not bust the entry.
  const key = quote.updatedAt
    ? pdfCacheKey({ id: quote.id, updatedAt: quote.updatedAt, lang, version: settings.version, today })
    : null;

  let pdf = key ? getCachedPdf(key) : null;
  const hit = pdf !== null;
  if (!pdf) {
    const branding = await getDocumentBranding("pdf");
    pdf = await renderQuotePdf(quote, branding, { lang, today });
    if (key) setCachedPdf(key, pdf);
  }

  return new NextResponse(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(pdf.byteLength),
      "Content-Disposition": localizedPdfDisposition(
        download ? "attachment" : "inline",
        quote.quotationNumber,
        lang
      ),
      // Customer PII: never in shared caches or the service worker.
      "Cache-Control": "private, no-store",
      "X-Pdf-Cache": hit ? "hit" : "miss",
    },
  });
}
