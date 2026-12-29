// A quote's customer link from being made to being answered, against a real,
// migrated Postgres. Skipped unless TEST_DATABASE_URL is set.
// WARNING: empties the quote tables and the users table in that database.
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth/guard", () => jest.requireActual("../../helpers/guard").guardMock());
jest.mock("@/services/settings", () => ({ getSettings: jest.fn() }));

import { sql } from "drizzle-orm";
import { createQuote } from "@/actions/create-quote";
import { deleteQuote } from "@/actions/delete-quote";
import { setQuoteStatus } from "@/actions/quote-status";
import { updateQuote } from "@/actions/update-quote";
import { db } from "@/db";
import { users } from "@/db/schema";
import type { Viewer } from "@/lib/auth/accounts";
import { quoteAnswerSchema, type QuoteAnswerInput } from "@/lib/schemas/quote-answer";
import { newShareKey, shareToken } from "@/lib/server/share-token";
import {
  StatusChanged,
  answerQuote,
  ensureQuoteLink,
  findOpenSharedQuote,
  findSharedQuote,
  linkCreator,
  quoteContentVersion,
  recordQuoteView,
  removeQuoteLink,
  type AnswerContext,
} from "@/services/quote-links";
import { getQuoteById, getQuotesList, rowsOf } from "@/services/quotes";
import { getSettings } from "@/services/settings";
import { SHARED_VIEWER } from "../../helpers/guard";
import { describeDb, useTestDatabase } from "../../helpers/test-database";
import { testSettings } from "../actions/helpers";

const ORIGINAL_ENV = { ...process.env };
const TODAY = "2026-10-09";
const ORIGIN = "https://quote.example.com";
const SIGNATURE = { strokes: [[10, 10, 200, 90, 300, 40]] };
const CONTEXT: AnswerContext = { today: TODAY, ip: "203.0.113.7", userAgent: "Safari", staff: null };

const input = (overrides: Record<string, unknown> = {}) => ({
  companyName: "Acme Corp",
  issuedDate: TODAY,
  validUntil: "2026-11-08",
  salesperson: "Alice",
  taxRate: 5,
  items: [{ productName: "Widget", quantity: 2, unitPrice: 100, isTaxable: true }],
  ...overrides,
});

async function create(overrides: Record<string, unknown> = {}): Promise<number> {
  const res = await createQuote(input(overrides));
  if (!res.success || res.id === undefined) throw new Error(`createQuote failed: ${JSON.stringify(res)}`);
  return res.id;
}

async function share(id: number, viewer: Viewer = SHARED_VIEWER): Promise<string> {
  const key = await ensureQuoteLink(viewer, id, { markSent: true, origin: ORIGIN });
  if (!key) throw new Error("no link");
  return shareToken(key);
}

/** The answer of someone looking at the page right now. */
async function answer(token: string, values: Partial<QuoteAnswerInput> = {}, context: Partial<AnswerContext> = {}) {
  const shown = await findSharedQuote(token);
  const parsed = quoteAnswerSchema.parse({
    decision: "accepted",
    name: "林佳蓉",
    signature: SIGNATURE,
    version: shown ? quoteContentVersion(shown) : "",
    ...values,
  });
  return answerQuote(token, parsed, { ...CONTEXT, ...context });
}

const eventsOf = async (id: number) => (await getQuoteById(id))!.events.map((event) => event.type);

describeDb("customer links against Postgres", () => {
  useTestDatabase();

  beforeAll(() => {
    process.env.AUTH_SECRET = "0123456789abcdef0123456789abcdef";
  });

  beforeEach(async () => {
    (getSettings as jest.Mock).mockResolvedValue(testSettings());
    await db.execute(
      sql`truncate quote_events, quotation_items, quotations, customers, quote_counters, users restart identity cascade`
    );
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  describe("the link", () => {
    it("is made once, and hands a draft over to the customer", async () => {
      const id = await create();
      const token = await share(id);
      expect(await share(id)).toBe(token);
      const quote = await getQuoteById(id);
      expect(quote).toMatchObject({ status: "sent", sentAt: expect.any(Date), link: { origin: ORIGIN, viewCount: 0 } });
      expect(await eventsOf(id)).toEqual(["status_changed", "link_created", "created"]);
      expect((await findSharedQuote(token))?.id).toBe(id);
    });

    it("gives the same link to two people who ask at once", async () => {
      const id = await create();
      const tokens = await Promise.all(Array.from({ length: 8 }, () => share(id)));
      expect(new Set(tokens).size).toBe(1);
      expect((await eventsOf(id)).filter((type) => type === "link_created")).toHaveLength(1);
    });

    it("leaves the status alone when asked to, and when the customer accepted", async () => {
      const id = await create();
      await ensureQuoteLink(SHARED_VIEWER, id, { markSent: false, origin: null });
      expect((await getQuoteById(id))?.status).toBe("draft");
      await answer(await share(id));
      await share(id);
      expect((await getQuoteById(id))?.status).toBe("accepted");
      expect((await getQuoteById(id))?.answers).toHaveLength(1);
    });

    it("puts a quote the customer declined back on offer when it is given out again", async () => {
      const id = await create();
      const token = await share(id);
      await answer(token, { decision: "declined", name: null, signature: null, comment: "太貴" });
      expect(await getQuoteById(id)).toMatchObject({ status: "rejected", decidedAt: expect.any(Date) });
      expect(await share(id)).toBe(token);
      expect(await getQuoteById(id)).toMatchObject({ status: "sent", decidedAt: null, answers: [] });
      expect((await answer(token)).refusal).toBeNull();
    });

    it("does not undo the customer's answer from a page that is behind", async () => {
      const id = await create();
      const token = await share(id);
      const handOver = (seen: "draft" | "sent" | "rejected") =>
        ensureQuoteLink(SHARED_VIEWER, id, { markSent: true, seen, origin: ORIGIN });
      // Nothing to change: it is with the customer already.
      expect(shareToken((await handOver("draft"))!)).toBe(token);
      await answer(token, { decision: "declined", name: null, signature: null, comment: "太貴" });
      const events = await eventsOf(id);
      for (const seen of ["draft", "sent"] as const) await expect(handOver(seen)).rejects.toThrow(StatusChanged);
      expect(await getQuoteById(id)).toMatchObject({ status: "rejected", answers: [{ comment: "太貴" }] });
      expect(await eventsOf(id)).toEqual(events);
      await handOver("rejected");
      expect(await getQuoteById(id)).toMatchObject({ status: "sent", answers: [] });
    });

    it("needs a quote, and a token this install signed", async () => {
      await expect(ensureQuoteLink(SHARED_VIEWER, 4242, { markSent: true, origin: null })).resolves.toBeNull();
      await expect(findSharedQuote(shareToken(newShareKey()))).resolves.toBeNull();
      await expect(findSharedQuote("a".repeat(36))).resolves.toBeNull();
    });

    it("stops working for good once it is turned off", async () => {
      const id = await create();
      const token = await share(id);
      await removeQuoteLink(SHARED_VIEWER, id);
      await removeQuoteLink(SHARED_VIEWER, id); // a second click is not an event
      expect(await findSharedQuote(token)).toBeNull();
      expect((await answer(token)).refusal).toBe("gone");
      const again = await share(id);
      expect(again).not.toBe(token);
      expect(await findSharedQuote(token)).toBeNull();
      expect((await eventsOf(id)).filter((type) => type === "link_removed")).toHaveLength(1);
    });

    it("shows nothing of a quote that went back to draft", async () => {
      const id = await create();
      const token = await share(id);
      await setQuoteStatus(id, "draft");
      expect(await findOpenSharedQuote(token)).toBeNull();
      expect((await answer(token)).refusal).toBe("draft");
      await setQuoteStatus(id, "sent");
      expect((await findOpenSharedQuote(token))?.id).toBe(id);
    });

    it("goes with its quote", async () => {
      const id = await create();
      const token = await share(id);
      await answer(token, { decision: "declined" });
      await expect(deleteQuote(id)).resolves.toMatchObject({ success: true });
      expect(await findSharedQuote(token)).toBeNull();
      const left = rowsOf(
        await db.execute(sql`select (select count(*) from quote_links)::int + (select count(*) from quote_answers)::int as n`)
      );
      expect(left).toEqual([{ n: 0 }]);
    });
  });

  it("counts openings, logs the first, and shows it in the list while the customer decides", async () => {
    const [opened, other] = [await create(), await create()];
    const token = await share(opened);
    await share(other);
    const viewed = async () => (await getQuotesList({ today: TODAY })).data.map((q) => [q.id, q.viewedAt !== null]);
    expect(await viewed()).toEqual([[other, false], [opened, false]]);

    await recordQuoteView(token);
    await recordQuoteView(token);
    await recordQuoteView("nonsense");
    expect(await viewed()).toEqual([[other, false], [opened, true]]);
    expect((await getQuoteById(opened))?.link).toMatchObject({ viewCount: 2, lastViewedAt: expect.any(Date) });
    expect((await eventsOf(opened)).filter((type) => type === "viewed")).toHaveLength(1);
  });

  describe("the answer", () => {
    it("accepts: name, signature, time and address are kept, and the quote is won", async () => {
      const id = await create();
      const token = await share(id);
      const { quote, refusal } = await answer(token);
      expect(refusal).toBeNull();
      expect(quote?.answers).toHaveLength(1);

      const saved = (await getQuoteById(id))!;
      expect(saved).toMatchObject({ status: "accepted", decidedAt: expect.any(Date) });
      expect(saved.answers).toEqual([
        expect.objectContaining({
          decision: "accepted",
          name: "林佳蓉",
          comment: null,
          signature: SIGNATURE,
          inPerson: false,
          ip: "203.0.113.7",
          userAgent: "Safari",
          withdrawnAt: null,
        }),
      ]);
      expect(saved.answers[0].createdAt).toEqual(saved.decidedAt);
      expect(saved.events[0]).toMatchObject({ type: "answered", actorName: null, data: { decision: "accepted", name: "林佳蓉" } });
    });

    it("declines with a reason", async () => {
      const id = await create();
      const { refusal } = await answer(await share(id), { decision: "declined", name: null, comment: "太貴了" });
      expect(refusal).toBeNull();
      expect(await getQuoteById(id)).toMatchObject({
        status: "rejected",
        answers: [{ decision: "declined", comment: "太貴了", signature: null }],
      });
    });

    it("names who was signed in on the device it was given on", async () => {
      const [alice] = await db.insert(users).values({ name: "Alice", email: "alice@acme.test" }).returning();
      const staff: Viewer = { user: { id: alice.id, name: "Alice", email: alice.email, role: "member" }, isAdmin: false };
      const id = await create();
      await answer(await share(id), {}, { staff });
      const quote = (await getQuoteById(id))!;
      expect(quote.answers[0].inPerson).toBe(true);
      expect(quote.events[0]).toMatchObject({ type: "answered", actorName: "Alice", data: { inPerson: true } });
    });

    it("is taken once, however many people press the button at the same time", async () => {
      const id = await create();
      const token = await share(id);
      const results = await Promise.all([
        answer(token),
        answer(token, { decision: "declined" }),
        answer(token),
        answer(token, { decision: "declined" }),
      ]);
      const refusals = results.map((result) => result.refusal);
      expect(refusals.filter((refusal) => refusal === null)).toHaveLength(1);
      expect(refusals.filter((refusal) => refusal === "answered")).toHaveLength(3);
      expect((await getQuoteById(id))?.answers).toHaveLength(1);
    });

    it("is refused after the last day, and taken on it", async () => {
      const id = await create({ validUntil: "2026-10-10" });
      const token = await share(id);
      expect((await answer(token, {}, { today: "2026-10-11" })).refusal).toBe("expired");
      expect((await answer(token, {}, { today: "2026-10-10" })).refusal).toBeNull();
    });

    it("is refused when the quote was edited since the page was opened", async () => {
      const id = await create();
      const token = await share(id);
      const version = quoteContentVersion((await findSharedQuote(token))!);
      await updateQuote(id, input({ items: [{ productName: "Widget", quantity: 2, unitPrice: 200, isTaxable: true }] }));
      expect((await answer(token, { version })).refusal).toBe("changed");
      expect((await getQuoteById(id))?.status).toBe("sent");

      // Changing the status and back is no edit: what they read still holds.
      const current = quoteContentVersion((await findSharedQuote(token))!);
      await setQuoteStatus(id, "draft");
      await setQuoteStatus(id, "sent");
      expect((await answer(token, { version: current })).refusal).toBeNull();
    });

    it("no longer stands once somebody changes the status, and the customer can answer again", async () => {
      const id = await create();
      const token = await share(id);
      await answer(token, { decision: "declined", comment: "太貴了" });
      await setQuoteStatus(id, "sent");
      expect((await getQuoteById(id))?.answers).toEqual([]);
      expect((await findSharedQuote(token))?.answers).toEqual([]);

      expect((await answer(token)).refusal).toBeNull();
      const quote = (await getQuoteById(id))!;
      expect(quote.answers.map((a) => a.decision)).toEqual(["accepted"]);
      // The first one stays on record.
      const all = rowsOf(
        await db.execute(sql`select decision, withdrawn_at is not null as withdrawn from quote_answers order by id`)
      );
      expect(all).toEqual([
        { decision: "declined", withdrawn: true },
        { decision: "accepted", withdrawn: false },
      ]);
    });
  });

  it("keeps an accepted quote as the customer agreed to it, until somebody means to reopen it", async () => {
    const id = await create();
    const token = await share(id);
    await answer(token);
    const signed = quoteContentVersion((await findSharedQuote(token))!);

    await expect(updateQuote(id, input({ title: "Other terms" }))).resolves.toMatchObject({ code: "LOCKED" });
    await expect(deleteQuote(id)).resolves.toMatchObject({ code: "LOCKED" });
    await expect(setQuoteStatus(id, "draft")).resolves.toMatchObject({ code: "SIGNED", signer: "林佳蓉" });
    const quote = (await getQuoteById(id))!;
    expect(quote).toMatchObject({ status: "accepted", answers: [{ name: "林佳蓉" }] });
    expect(quoteContentVersion(quote)).toBe(signed);

    await expect(setQuoteStatus(id, "draft", { voidSignature: true })).resolves.toMatchObject({ success: true });
    expect(await getQuoteById(id)).toMatchObject({ status: "draft", answers: [] });
    await expect(updateQuote(id, input({ title: "Other terms" }))).resolves.toMatchObject({ success: true });

    // Accepted by hand: there is nothing to void, but it is locked just the same.
    await setQuoteStatus(id, "accepted");
    await expect(updateQuote(id, input())).resolves.toMatchObject({ code: "LOCKED" });
    await expect(setQuoteStatus(id, "sent")).resolves.toMatchObject({ success: true });
    await expect(deleteQuote(id)).resolves.toMatchObject({ success: true });
  });

  it("knows whom to tell about the answer: whoever made the link, while they have an account", async () => {
    const [alice] = await db.insert(users).values({ name: "Alice", email: "alice@acme.test" }).returning();
    const viewer: Viewer = { user: { id: alice.id, name: "Alice", email: alice.email, role: "member" }, isAdmin: false };
    const [own, shared] = [await create(), await create()];
    await share(own, viewer);
    await share(shared);
    await expect(linkCreator(own)).resolves.toEqual({ email: "alice@acme.test", origin: ORIGIN });
    await expect(linkCreator(shared)).resolves.toEqual({ email: null, origin: ORIGIN });
    await db.execute(sql`update users set active = false`);
    await expect(linkCreator(own)).resolves.toEqual({ email: null, origin: ORIGIN });
    await db.execute(sql`delete from users`);
    await expect(linkCreator(own)).resolves.toEqual({ email: null, origin: ORIGIN });
    await expect(linkCreator(4242)).resolves.toEqual({ email: null, origin: null });
  });
});
