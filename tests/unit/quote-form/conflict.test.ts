import { createDraftCarrier, expectedVersionArg } from "@/components/quote-form/conflict";
import { quoteDraftKey, quoteDraftPrefix, quoteVersion } from "@/components/quote-form/form-model";
import {
  DRAFT_VERSION,
  draftToOffer,
  writeDraft,
  type DraftStorage,
  type StoredDraft,
} from "@/hooks/use-form-draft";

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

const draft = (savedAt: number, title: string): StoredDraft<{ title: string }> => ({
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

describe("draftToOffer", () => {
  const key = quoteDraftKey({ id: 7, updatedAt: 200 });
  const olderPrefix = quoteDraftPrefix(7);
  type Drafts = Record<string, [savedAt: number, title: string]>;
  const offer = (drafts: Drafts, options?: Parameters<typeof draftToOffer<{ title: string }>>[2]) => {
    const storage = new MemoryStorage();
    for (const [name, [savedAt, title]] of Object.entries(drafts)) writeDraft(storage, name, { title }, savedAt);
    const offered = draftToOffer<{ title: string }>(storage, key, options);
    return offered && [offered.values.title, offered.outdated ?? false];
  };

  it("offers the stored draft, else the one handed over, else nothing", () => {
    expect(offer({})).toBeNull();
    expect(offer({ [key]: [10, "stored"] })).toEqual(["stored", false]);
    expect(offer({}, { seed: draft(20, "seed") })).toEqual(["seed", true]);
  });

  it("offers what was typed into an older version of the quote", () => {
    const older: Drafts = { "qs:draft:edit:7:100": [10, "first"], "qs:draft:edit:7:150": [20, "second"] };
    expect(offer(older, { olderPrefix })).toEqual(["second", true]);
    // Only of this quote, and only when its versions are asked for.
    expect(offer({ "qs:draft:edit:70:100": [10, "another"], "qs:draft:new": [10, "new"] }, { olderPrefix })).toBeNull();
    expect(offer(older)).toBeNull();
  });

  it("prefers whichever is newest", () => {
    const seed = draft(20, "seed");
    expect(offer({ [key]: [10, "stored"] }, { seed })).toEqual(["seed", true]);
    expect(offer({ [key]: [30, "stored"], "qs:draft:edit:7:100": [25, "older"] }, { seed, olderPrefix })).toEqual(["stored", false]);
    expect(offer({ [key]: [10, "stored"], "qs:draft:edit:7:100": [25, "older"] }, { seed, olderPrefix })).toEqual(["older", true]);
  });

  it("still knows after a reload that it was typed into an older version", () => {
    const storage = new MemoryStorage();
    writeDraft(storage, "qs:draft:edit:7:100", { title: "mine" }, 5);
    const offered = draftToOffer<{ title: string }>(storage, key, { olderPrefix })!;
    writeDraft(storage, key, offered.values, offered.savedAt, offered);
    expect(draftToOffer(storage, key, { olderPrefix })).toEqual({ ...draft(5, "mine"), outdated: true });
    // What is written there from here on is not.
    writeDraft(storage, key, { title: "mine, checked" }, 6);
    expect(draftToOffer(storage, key, { olderPrefix })).toEqual(draft(6, "mine, checked"));
  });
});
