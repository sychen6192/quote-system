import "server-only";
import type { db } from "@/db";
import { quoteEvents } from "@/db/schema";
import type { Viewer } from "@/lib/auth/accounts";

export const QUOTE_EVENT_TYPES = [
  "created",
  "updated",
  "status_changed",
  "emailed",
  "duplicated",
  "link_created",
  "link_removed",
  // the customer's own: opened their page, accepted or declined there
  "viewed",
  "answered",
] as const;

export type QuoteEventType = (typeof QUOTE_EVENT_TYPES)[number];

/** The db itself or a transaction handle from db.transaction(). */
export type DbExecutor =
  | typeof db
  | Parameters<Parameters<(typeof db)["transaction"]>[0]>[0];

/**
 * Who the log says did something: the account by the name it has now, so a
 * borrowed name does not stay behind, or the last name of one that is gone.
 */
export function eventActor(event: { user: { name: string } | null; actorName: string | null }): string | null {
  return event.user?.name ?? event.actorName;
}

/** Appends to a quote's activity log; call inside the transaction that made the change. */
export async function recordQuoteEvent(
  tx: DbExecutor,
  viewer: Viewer,
  quoteId: number,
  type: QuoteEventType,
  data: Record<string, unknown> = {}
): Promise<void> {
  const { user } = viewer;
  await tx
    .insert(quoteEvents)
    .values({ quoteId, type, data, userId: user?.id ?? null, actorName: user?.name ?? null });
}
