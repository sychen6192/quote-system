import type { NextRequest } from "next/server";
import { assertAuthenticated, isUnauthenticatedError } from "@/lib/auth/guard";
import { jsonError, requestLocale } from "@/lib/auth/http";
import { todayInTimeZone } from "@/lib/dates";
import { priceListExample, priceListFilename, priceListToCsv } from "@/services/export";
import { getAllProducts } from "@/services/price-list";
import { getSettings } from "@/services/settings";

export const dynamic = "force-dynamic";

/** GET /api/export/products?lang= → the price list as CSV; `&example=1` → one to fill in and import. */
export async function GET(request: NextRequest) {
  try {
    await assertAuthenticated();
  } catch (error) {
    if (isUnauthenticatedError(error)) return jsonError("UNAUTHENTICATED", 401);
    throw error;
  }

  const params = request.nextUrl.searchParams;
  const locale = requestLocale(request, params.get("lang") ?? "");
  try {
    const settings = await getSettings();
    const example = params.get("example") === "1";
    const csv = example
      ? priceListExample(locale, settings.money.currency)
      : priceListToCsv(await getAllProducts(), locale);
    const filename = example
      ? "price-list-example.csv"
      : priceListFilename(todayInTimeZone(settings.region.timezone));
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch (error) {
    console.error("Price list export failed:", error);
    return jsonError("INTERNAL", 500);
  }
}
