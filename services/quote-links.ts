// The page where a customer reads a quote and answers it, without signing in:
// its address, who opened it, and the answer. Also see app/[locale]/q/[token].
import "server-only";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { quotationItems, quotations, quoteAnswers, quoteLinks, users } from "@/db/schema";
import type { Viewer } from "@/lib/auth/accounts";
import { formValuesFromRecord, type QuoteRecord } from "@/lib/quote-view";
import type { QuoteAnswer } from "@/lib/schemas/quote-answer";
import { newShareKey, shareKeyOf } from "@/lib/server/share-token";
import { displayStatus, normalizeStatus, type QuoteStatus } from "@/lib/status";
import { recordQuoteEvent, type DbExecutor } from "@/services/events";

/** Relational `with` clause: the customer's answer that stands, if there is one. */
export const standingAnswer = {
  where: isNull(quoteAnswers.withdrawnAt),
  orderBy: [desc(quoteAnswers.id)],
  limit: 1,
};

const CUSTOMER: Viewer = { user: null, isAdmin: false };

/** The quote no longer has the status that the page showed: the customer declined, or a colleague was faster. */
export class StatusChanged extends Error {
  constructor(quoteId: number, status: QuoteStatus, seen: QuoteStatus) {
    super(`Quote ${quoteId} is ${status}, not ${seen}`);
  }
}

/** Not with the customer: offering the quote changes this. */
const isClosed = (status: QuoteStatus) => status === "draft" || status === "rejected";

/**
 * The key of the quote's link, which is made if there is none; null without
 * such a quote. `markSent`: the customer gets the address now, so the quote is
 * with them (see offerQuote). Throws StatusChanged if that would change a
 * status other than the one the page showed (`seen`).
 *
 * @param origin where the viewer uses the app, kept for the email about the answer
 */
export async function ensureQuoteLink(
  viewer: Viewer,
  quoteId: number,
  { markSent, seen, origin }: { markSent: boolean; seen?: QuoteStatus; origin: string | null }
): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [quote] = await tx
      .select({ status: quotations.status })
      .from(quotations)
      .where(eq(quotations.id, quoteId))
      .for("update");
    if (!quote) return null;
    const status = normalizeStatus(quote.status);
    if (markSent && isClosed(status) && seen !== undefined && seen !== status) {
      throw new StatusChanged(quoteId, status, seen);
    }
    // Not joined above: whoever had to wait for the lock would miss the link made meanwhile.
    const [link] = await tx.select({ key: quoteLinks.key }).from(quoteLinks).where(eq(quoteLinks.quoteId, quoteId));

    let key = link?.key;
    if (!key) {
      key = newShareKey();
      await tx.insert(quoteLinks).values({ quoteId, key, createdBy: viewer.user?.id ?? null, origin });
      await recordQuoteEvent(tx, viewer, quoteId, "link_created");
    }
    if (markSent) await offerQuote(tx, viewer, quoteId, status);
    return key;
  });
}

/** The address stops working for good: a new link gets a new one. */
export async function removeQuoteLink(viewer: Viewer, quoteId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const removed = await tx
      .delete(quoteLinks)
      .where(eq(quoteLinks.quoteId, quoteId))
      .returning({ quoteId: quoteLinks.quoteId });
    if (removed.length > 0) await recordQuoteEvent(tx, viewer, quoteId, "link_removed");
  });
}

/** Whoever made the link: their address, as long as they still have an account, and where they use the app. */
export async function linkCreator(quoteId: number): Promise<{ email: string | null; origin: string | null }> {
  const [row] = await db
    .select({ email: users.email, origin: quoteLinks.origin })
    .from(quoteLinks)
    .leftJoin(users, and(eq(users.id, quoteLinks.createdBy), eq(users.active, true)))
    .where(eq(quoteLinks.quoteId, quoteId))
    .limit(1);
  return row ?? { email: null, origin: null };
}

function sharedQuote(executor: DbExecutor, quoteId: number) {
  return executor.query.quotations.findFirst({
    where: eq(quotations.id, quoteId),
    with: {
      customer: true,
      items: { orderBy: [asc(quotationItems.position), asc(quotationItems.id)] },
      answers: standingAnswer,
    },
  });
}

export type SharedQuote = NonNullable<Awaited<ReturnType<typeof sharedQuote>>>;

async function quoteIdOf(token: string): Promise<number | null> {
  const key = shareKeyOf(token);
  if (!key) return null;
  const [row] = await db
    .select({ quoteId: quoteLinks.quoteId })
    .from(quoteLinks)
    .where(eq(quoteLinks.key, key))
    .limit(1);
  return row?.quoteId ?? null;
}

/** The quote behind a customer's link, or null once the link is gone. */
export async function findSharedQuote(token: string): Promise<SharedQuote | null> {
  const quoteId = await quoteIdOf(token);
  return quoteId === null ? null : ((await sharedQuote(db, quoteId)) ?? null);
}

/** The same, unless it was taken back to draft: then its content is nobody's business yet. */
export async function findOpenSharedQuote(token: string): Promise<SharedQuote | null> {
  const quote = await findSharedQuote(token);
  return quote && normalizeStatus(quote.status) !== "draft" ? quote : null;
}

/** Counts the customer opening their page; the first time also goes into the activity log. */
export async function recordQuoteView(token: string): Promise<void> {
  const key = shareKeyOf(token);
  if (!key) return;
  await db.transaction(async (tx) => {
    const [link] = await tx
      .update(quoteLinks)
      .set({ viewCount: sql`${quoteLinks.viewCount} + 1`, lastViewedAt: new Date() })
      .where(eq(quoteLinks.key, key))
      .returning({ quoteId: quoteLinks.quoteId, viewCount: quoteLinks.viewCount });
    if (link?.viewCount === 1) await recordQuoteEvent(tx, CUSTOMER, link.quoteId, "viewed");
  });
}

/**
 * Names the content a customer was shown. Their answer brings it back, so
 * nobody accepts an edit they have not seen; a change of status is no edit.
 */
export function quoteContentVersion(quote: QuoteRecord): string {
  return createHash("sha256").update(JSON.stringify(formValuesFromRecord(quote))).digest("base64url");
}

/** Why an answer was not taken: no such link, taken back to draft, answered before, too late, or edited meanwhile. */
export type AnswerRefusal = "gone" | "draft" | "answered" | "expired" | "changed";

export type AnswerContext = {
  /** YYYY-MM-DD in the business timezone */
  today: string;
  ip: string | null;
  userAgent: string | null;
  /** the person signed in on the device it was given on, if any */
  staff: Viewer | null;
};

/** Takes the customer's answer and sets the quote's status accordingly. */
export async function answerQuote(
  token: string,
  answer: QuoteAnswer,
  { today, ip, userAgent, staff }: AnswerContext
): Promise<{ quote: SharedQuote; refusal: null } | { quote: null; refusal: AnswerRefusal }> {
  const refuse = (refusal: AnswerRefusal) => ({ quote: null, refusal });
  const quoteId = await quoteIdOf(token);
  if (quoteId === null) return refuse("gone");

  return db.transaction(async (tx) => {
    await tx.select({ id: quotations.id }).from(quotations).where(eq(quotations.id, quoteId)).for("update");
    const quote = await sharedQuote(tx, quoteId);
    if (!quote) return refuse("gone");
    const status = displayStatus(quote.status, quote.validUntil, today);
    if (normalizeStatus(quote.status) === "draft") return refuse("draft");
    if (status === "accepted" || status === "rejected") return refuse("answered");
    if (status === "expired") return refuse("expired");
    if (quoteContentVersion(quote) !== answer.version) return refuse("changed");

    const now = new Date();
    const { decision, name, comment, signature } = answer;
    await tx.insert(quoteAnswers).values({
      quoteId,
      decision,
      name,
      comment,
      signature,
      inPerson: staff !== null,
      ip,
      userAgent,
      createdAt: now,
    });
    await tx
      .update(quotations)
      .set({ status: decision === "accepted" ? "accepted" : "rejected", decidedAt: now, updatedAt: now })
      .where(eq(quotations.id, quoteId));
    await recordQuoteEvent(tx, staff ?? CUSTOMER, quoteId, "answered", {
      decision,
      name,
      comment,
      inPerson: staff !== null,
    });
    return { quote: (await sharedQuote(tx, quoteId)) ?? quote, refusal: null };
  });
}

/** Who accepted the quote online, while that stands; null if nobody did. */
export async function signerOf(tx: DbExecutor, quoteId: number): Promise<string | null> {
  const [answer] = await tx
    .select({ name: quoteAnswers.name })
    .from(quoteAnswers)
    .where(
      and(eq(quoteAnswers.quoteId, quoteId), eq(quoteAnswers.decision, "accepted"), isNull(quoteAnswers.withdrawnAt))
    )
    .limit(1);
  return answer ? (answer.name ?? "") : null;
}

/**
 * The quote goes out to the customer: a draft becomes sent, and so does one
 * they declined, which they can answer again. Call it with the row locked.
 */
export async function offerQuote(tx: DbExecutor, viewer: Viewer, quoteId: number, from: QuoteStatus): Promise<void> {
  if (!isClosed(from)) return;
  const now = new Date();
  await tx
    .update(quotations)
    .set({ status: "sent", sentAt: now, decidedAt: null, updatedAt: now })
    .where(eq(quotations.id, quoteId));
  await recordQuoteEvent(tx, viewer, quoteId, "status_changed", { from, to: "sent" });
  await withdrawAnswer(tx, quoteId);
}

/** The customer's answer no longer stands, e.g. because the quote was reopened. */
export async function withdrawAnswer(tx: DbExecutor, quoteId: number): Promise<void> {
  await tx
    .update(quoteAnswers)
    .set({ withdrawnAt: new Date() })
    .where(and(eq(quoteAnswers.quoteId, quoteId), isNull(quoteAnswers.withdrawnAt)));
}
