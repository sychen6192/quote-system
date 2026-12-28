import { createDraftCarrier, expectedVersionArg, ontoLatest } from "@/components/quote-form/conflict";
import { quoteDraftKey, quoteDraftPrefix, quoteVersion } from "@/components/quote-form/form-model";
import {
  DRAFT_VERSION,
  createFormDrafts,
  writeDraft,
  type DraftStorage,
  type FoundDraft,
  type FormDraftsOptions,
} from "@/lib/form-drafts";
import type { QuoteFormValues } from "@/lib/schemas/quote";

class MemoryStorage implements DraftStorage {
  map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}

const draft = (savedAt: number, title: string): FoundDraft<{ title: string }> => ({
  key: "qs:draft:edit:7:100#mine",
  version: DRAFT_VERSION,
  savedAt,
  values: { title },
});

describe("quoteVersion", () => {
  it("is updatedAt in epoch ms, the way updateQuote compares it", () => {
    const at = new Date("2026-10-10T08:30:00.123Z");
    expect(quoteVersion(at)).toBe(at.getTime());
    expect(quoteVersion(at.toISOString())).toBe(at.getTime());
    expect(quoteVersion(at.getTime())).toBe(at.getTime());
  });

  it("is null for a quote never edited (and for unreadable values)", () => {
    expect(quoteVersion(null)).toBeNull();
    expect(quoteVersion(undefined)).toBeNull();
    expect(quoteVersion("not a date")).toBeNull();
    expect(quoteVersion(new Date(NaN))).toBeNull();
  });
});

describe("expectedVersionArg", () => {
  it("sends the loaded version on a normal save", () => {
    expect(expectedVersionArg(1760085000123, { overwrite: false })).toBe(1760085000123);
    // Never edited since creation: still checked (null), not skipped.
    expect(expectedVersionArg(null, { overwrite: false })).toBeNull();
  });

  it("sends nothing for Save anyway, so the server skips the check", () => {
    expect(expectedVersionArg(1760085000123, { overwrite: true })).toBeUndefined();
    expect(expectedVersionArg(null, { overwrite: true })).toBeUndefined();
  });
});

describe("createDraftCarrier", () => {
  it("hands the edits to the editor of the newer version only", () => {
    const carrier = createDraftCarrier<{ title: string }>();
    const edits = draft(5, "mine");
    carrier.hold({ quoteId: 7, fromVersion: 100, draft: edits });
    // The editor that parked them (same version) does not take them back…
    expect(carrier.peek(7, 100)).toBeNull();
    // …nor does another quote's editor.
    expect(carrier.peek(8, 200)).toBeNull();
    expect(carrier.peek(7, 200)).toBe(edits);
    carrier.release(edits);
    expect(carrier.peek(7, 200)).toBeNull();
  });

  it("works for a quote that was never edited before (version null)", () => {
    const carrier = createDraftCarrier<{ title: string }>();
    const edits = draft(5, "mine");
    carrier.hold({ quoteId: 7, fromVersion: null, draft: edits });
    expect(carrier.peek(7, null)).toBeNull();
    expect(carrier.peek(7, 300)).toBe(edits);
  });

  it("release() of an older hand-over keeps a newer one", () => {
    const carrier = createDraftCarrier<{ title: string }>();
    const first = draft(1, "first");
    const second = draft(2, "second");
    carrier.hold({ quoteId: 7, fromVersion: 100, draft: first });
    carrier.hold({ quoteId: 7, fromVersion: 100, draft: second });
    carrier.release(first);
    expect(carrier.peek(7, 200)).toBe(second);
  });
});

describe("ontoLatest", () => {
  const line = { productName: "Bolt", description: "", unit: "box", quantity: 1, unitPrice: 100, isTaxable: true };
  const base: QuoteFormValues = {
    companyName: "Acme", contactPerson: "Ada", email: "", phone: "", vatNumber: "", address: "",
    title: "", salesperson: "Sam", issuedDate: "2026-12-01", validUntil: "2026-12-31", currency: "TWD",
    items: [line, { ...line, productName: "Nut", unitPrice: 20 }],
    taxRate: 5, discountType: "amount", discountValue: 0, otherFees: 0,
    paymentMethod: "", shippingMethod: "", shippingDate: "", notes: "", terms: "",
  };
  type Changes = Partial<QuoteFormValues>;
  const merge = (typed: Changes, latest: Changes) => {
    const { values, both } = ontoLatest({ base, typed: { ...base, ...typed }, latest: { ...base, ...latest } });
    const changed = Object.entries(values).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(base[field as keyof QuoteFormValues]));
    return { ...Object.fromEntries(changed), both };
  };
  const priced = (first: number | string, second: number | string = 20) => [
    { ...line, unitPrice: first },
    { ...line, productName: "Nut", unitPrice: second },
  ];

  it("keeps what was changed since where nothing was typed", () => {
    expect(merge({ title: "Typed" }, { items: priced(120), notes: "New" })).toEqual({
      title: "Typed", items: priced(120), notes: "New", both: [],
    });
    // Text in a field of a number is no change by itself, nor is a space.
    expect(merge({ title: "Typed", items: priced("100"), notes: " " }, { items: priced(120) })).toEqual({ title: "Typed", items: priced(120), both: [] });
  });

  it("is the latest version when that has all of it", () => {
    expect(merge({ title: "Typed", items: priced("120.00") }, { title: "Typed", items: priced(120) })).toEqual({
      title: "Typed", items: priced("120.00"), both: [],
    });
  });

  it("goes by what was typed where both changed the same, and says where", () => {
    expect(merge({ title: "Typed", taxRate: "8" }, { title: "Theirs", taxRate: 10, notes: "New" })).toEqual({
      title: "Typed", taxRate: "8", notes: "New", both: ["details", "totals"],
    });
  });

  it("merges the lines of the items while they are the same ones", () => {
    expect(merge({ items: priced("90") }, { items: priced(100, 25) })).toEqual({ items: priced("90", 25), both: ["items"] });
    // One was added, taken out or replaced: those that were typed stand.
    const typed = [...priced(100), { ...line, productName: "Washer" }];
    expect(merge({ items: typed }, { items: priced(120) })).toEqual({ items: typed, both: ["items"] });
    expect(merge({ items: priced("90") }, { items: typed })).toEqual({ items: priced("90"), both: ["items"] });
    expect(merge({ items: typed }, { title: "Theirs" })).toEqual({ title: "Theirs", items: typed, both: [] });
  });

  it("does not mix two sizes of a product that have changed places", () => {
    const m3 = { ...line, description: "M3", unitPrice: 10 };
    const m4 = { ...line, description: "M4", unitPrice: 20 };
    const before = { ...base, items: [m3, m4] };
    const theirs = { ...before, items: [{ ...m3, quantity: 500 }, m4] };
    expect(ontoLatest({ base: before, typed: { ...before, items: [m4, m3] }, latest: theirs }).values.items).toEqual([m4, m3]);
    expect(ontoLatest({ base: before, typed: { ...before, items: [m3, { ...m4, unitPrice: "25" }] }, latest: theirs }).values.items).toEqual([
      { ...m3, quantity: 500 },
      { ...m4, unitPrice: "25" },
    ]);
  });

  it("does not put a contact under another company", () => {
    const other = { companyName: "Globex", contactPerson: "Gus" };
    expect(merge(other, { phone: "0912" })).toEqual({ ...other, both: ["customer"] });
    expect(merge({ phone: "0912" }, other)).toEqual({ phone: "0912", both: ["customer"] });
    expect(merge({ phone: "0912" }, { email: "ada@example.test" })).toEqual({ phone: "0912", email: "ada@example.test", both: [] });
    expect(merge({ title: "Typed" }, other)).toEqual({ ...other, title: "Typed", both: [] });
  });

  it("does not put amounts in another currency, or a percentage where there is an amount", () => {
    const inDollars = { currency: "USD", items: priced(4, 1) };
    expect(merge({ items: priced("90") }, inDollars)).toEqual({ items: priced("90"), both: ["items"] });
    expect(merge({ otherFees: 50 }, inDollars)).toEqual({ otherFees: 50, both: ["items"] });
    expect(merge({ title: "Typed" }, inDollars)).toEqual({ ...inDollars, title: "Typed", both: [] });
    expect(merge({ discountValue: 500 }, { discountType: "percent", discountValue: 10 })).toEqual({ discountValue: 500, both: ["totals"] });
  });
});

describe("drafts of a quote that has been changed since", () => {
  type Values = { title: string };
  type Drafts = Record<string, [savedAt: number, title: string]>;
  const stored = (drafts: Drafts) => {
    const storage = new MemoryStorage();
    for (const [name, [savedAt, title]] of Object.entries(drafts)) writeDraft(storage, name, { title }, savedAt);
    return storage;
  };
  /** The editor of quote 7 as saved at 200, titled "saved". */
  const open = (storage: DraftStorage | null, options: Partial<FormDraftsOptions<Values>> = {}) =>
    createFormDrafts<Values>({
      key: quoteDraftKey({ id: 7, updatedAt: 200 }),
      versionsPrefix: quoteDraftPrefix(7),
      initial: { title: "saved" },
      getStorage: () => storage,
      page: { get: () => undefined, set: () => {} },
      ...options,
    });
  const offers = (...args: Parameters<typeof open>) =>
    open(...args).offers().map(({ values, outdated }) => [values.title, outdated ?? false]);
  const current = quoteDraftKey({ id: 7, updatedAt: 200 });

  it("offers what was typed into any version of the quote, the newest first", () => {
    expect(offers(stored({}))).toEqual([]);
    expect(
      offers(
        stored({
          "qs:draft:edit:7:100": [10, "first"],
          [`${current}#1`]: [15, "stored"],
          "qs:draft:edit:7:150#1": [20, "second"],
          "qs:draft:edit:70:100": [30, "another quote"],
          "qs:draft:new": [40, "a new one"],
        })
      )
    ).toEqual([["second", true], ["stored", false], ["first", true]]);
  });

  it("offers what an editor hands over, once", () => {
    const handedOver = draft(20, "mine");
    const storage = stored({ [handedOver.key]: [20, "mine"] });
    const form = open(storage, { handedOver });
    expect(form.offers().map(({ values, outdated }) => [values.title, outdated])).toEqual([["mine", true]]);
    form.begin(1_000);
    expect([...storage.map.keys()]).toEqual([expect.stringMatching(/^qs:draft:edit:7:200#/)]);
    // Still known after a reload to be typed into an older version.
    expect(offers(storage)).toEqual([["mine", true]]);
    // Restored, it is one of this version.
    form.restore(form.offers()[0], { title: "saved" }, 1_001);
    expect(offers(storage)).toEqual([["mine", false]]);
    // Without storage, it is there all the same.
    expect(offers(null, { handedOver })).toEqual([["mine", true]]);
  });

  it("deletes what the saved quote has meanwhile", () => {
    const storage = stored({ "qs:draft:edit:7:100#1": [10, "saved"], "qs:draft:edit:7:100#2": [10, "more"] });
    open(storage).begin(1_000);
    expect([...storage.map.keys()]).toEqual(["qs:draft:edit:7:100#2"]);
  });
});
