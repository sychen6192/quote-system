import "server-only";
import { asc, eq } from "drizzle-orm";
import { customers, quotationItems, type quotations } from "@/db/schema";
import type { QuoteRecordValues } from "@/lib/quote-view";
import type { DbExecutor } from "@/services/events";

/** Whether the quote says exactly that already: an earlier save went through, but its answer got lost. */
export async function alreadySaved(
  tx: DbExecutor,
  quote: typeof quotations.$inferSelect,
  values: QuoteRecordValues
): Promise<boolean> {
  const says = (row: Record<string, unknown> | undefined, written: Record<string, unknown>) =>
    row !== undefined && Object.entries(written).every(([column, value]) => row[column] === value);
  if (quote.customerId === null || !says(quote, values.quote)) return false;
  const [customer] = await tx.select().from(customers).where(eq(customers.id, quote.customerId));
  const items = await tx
    .select()
    .from(quotationItems)
    .where(eq(quotationItems.quotationId, quote.id))
    .orderBy(asc(quotationItems.position), asc(quotationItems.id));
  return (
    says(customer, values.customer) &&
    items.length === values.items.length &&
    values.items.every((item, i) => says(items[i], item))
  );
}
