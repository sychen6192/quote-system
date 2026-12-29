import { createDraftStatusStore } from "@/hooks/use-form-draft";
import {
  DRAFT_MAX_AGE_MS,
  createFormDrafts,
  draftDiffers,
  hasTyped,
  pruneDrafts,
  readDraft,
  removeDraft,
  writeDraft,
  type DraftStorage,
  type FormDraftsOptions,
  type PageMemory,
} from "@/lib/form-drafts";

class MemoryStorage implements DraftStorage {
  map = new Map<string, string>();
  quota = Infinity;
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
    if (value.length > this.quota) {
      throw new DOMException("quota", "QuotaExceededError");
    }
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}

describe("draft storage", () => {
  it("round-trips a draft", () => {
    const storage = new MemoryStorage();
    expect(writeDraft(storage, "k", { a: 1 }, 123)).toBe(true);
    expect(readDraft(storage, "k")).toEqual({ version: 1, savedAt: 123, values: { a: 1 } });
  });

  it("reports quota errors instead of throwing", () => {
    const storage = new MemoryStorage();
    storage.quota = 5;
    expect(writeDraft(storage, "k", { a: "long value" }, 1)).toBe(false);
    expect(readDraft(storage, "k")).toBeNull();
  });

  it("survives missing or throwing storage", () => {
    expect(writeDraft(null, "k", {}, 1)).toBe(false);
    expect(readDraft(null, "k")).toBeNull();
    const broken: DraftStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(readDraft(broken, "k")).toBeNull();
    expect(writeDraft(broken, "k", {}, 1)).toBe(false);
    expect(() => removeDraft(broken, "k")).not.toThrow();
    expect(() => pruneDrafts(broken)).not.toThrow();
  });

  it("ignores corrupt or foreign values", () => {
    const storage = new MemoryStorage();
    storage.setItem("a", "{not json");
    storage.setItem("b", JSON.stringify({ version: 99, savedAt: 1, values: {} }));
    storage.setItem("c", JSON.stringify({ version: 1, savedAt: "x", values: {} }));
    storage.setItem("d", JSON.stringify({ version: 1, savedAt: 1, values: null }));
    for (const key of ["a", "b", "c", "d", "missing"]) {
      expect(readDraft(storage, key)).toBeNull();
    }
  });

  it("prunes old drafts, unless they are to be kept, and what cannot be read", () => {
    const storage = new MemoryStorage();
    writeDraft(storage, "qs:draft:new", { a: 1 }, 100);
    writeDraft(storage, "qs:draft:new:from:4#1", { a: 1 }, 100);
    writeDraft(storage, "qs:draft:edit:7:0", { a: 1 }, 5_000);
    storage.setItem("qs:draft:new:from:9", "not json");
    storage.setItem("theme", "dark");
    pruneDrafts(storage, { savedBefore: 1_000, keep: (key) => key === "qs:draft:new" });
    expect([...storage.map.keys()]).toEqual(["qs:draft:new", "qs:draft:edit:7:0", "theme"]);
    pruneDrafts(storage);
    expect([...storage.map.keys()]).toEqual(["theme"]);
  });
});

type Quote = { customer?: string; title?: string; notes?: string; items?: { name: string; price?: number | string }[] };

/** A browser: its storage, and what is open in it. Times are counted, not measured. */
function browser(storage: DraftStorage = new MemoryStorage()) {
  let now = 1_000;
  const pages: { memory: PageMemory }[] = [];
  /** Opens a form: in a new page, or in the same one when that is loaded again. */
  const open = (options: Partial<FormDraftsOptions<Quote>> = {}, memory?: PageMemory) => {
    let mine: string | undefined;
    const page = memory ?? { get: () => mine, set: (key: string) => void (mine = key) };
    pages.push({ memory: page });
    const initial = options.initial ?? {};
    const drafts = createFormDrafts<Quote>({ key: "qs:draft:new", initial, getStorage: () => storage, page, ...options });
    const offered = drafts.offers();
    drafts.begin(now);
    let values = initial;
    return {
      drafts,
      offered: offered.map((draft) => draft.values.customer ?? draft.values.title),
      values: () => values,
      type(change: Quote) {
        values = { ...values, ...change };
        return drafts.write(values, ++now);
      },
      restore(index = 0) {
        const { values: next, isKept } = drafts.restore(offered[index], values, ++now);
        values = next;
        return isKept;
      },
      discard: (index = 0) => drafts.discard(offered[index]),
      send: () => drafts.send(values, ++now),
      reload: (again: Partial<FormDraftsOptions<Quote>> = options) => open(again, page),
    };
  };
  return {
    storage,
    open,
    later: (ms: number) => void (now += ms),
    stored: () => {
      const found: (string | undefined)[] = [];
      for (let i = 0; i < storage.length!; i++) {
        const { values } = readDraft<Quote>(storage, storage.key!(i)!) ?? {};
        found.push(values?.customer ?? values?.title);
      }
      return found.sort();
    },
  };
}

describe("drafts of several forms", () => {
  it("keeps an unfinished quote while another one is typed and saved", () => {
    const { open, stored } = browser();
    open().type({ customer: "Alpha", notes: "Twenty minutes of typing" });
    const second = open();
    expect(second.offered).toEqual(["Alpha"]);
    second.type({ customer: "Beta" });
    expect(stored()).toEqual(["Alpha", "Beta"]);
    second.send();
    second.drafts.clear();
    const third = open();
    expect(third.offered).toEqual(["Alpha"]);
    third.restore();
    expect(third.values()).toEqual({ customer: "Alpha", notes: "Twenty minutes of typing" });
  });

  it("keeps each of two that are open side by side, and knows its own after a reload", () => {
    const { open, stored } = browser();
    const [one, two] = [open(), open()];
    one.type({ customer: "One" });
    two.type({ customer: "Two" });
    expect(open().offered).toEqual(["Two", "One"]);
    // The newest first, but what was typed into this page before anything else.
    const again = one.reload();
    expect(again.offered).toEqual(["One", "Two"]);
    again.restore();
    again.drafts.clear();
    expect(stored()).toEqual(["Two"]);
    expect(two.reload().offered).toEqual(["Two"]);
  });

  it("offers one that was left before the upgrade", () => {
    const { storage, open, stored } = browser();
    writeDraft(storage, "qs:draft:new", { customer: "From 1.0" }, 5);
    const form = open();
    expect(form.offered).toEqual(["From 1.0"]);
    form.restore();
    form.type({ title: "now" });
    expect(stored()).toEqual(["From 1.0"]);
    form.drafts.clear();
    expect(stored()).toEqual([]);
  });

  it("leaves a form alone whose draft is restored in another tab meanwhile", () => {
    const { open, stored } = browser();
    const first = open();
    first.type({ customer: "Alpha" });
    const second = open();
    first.type({ notes: "typed after that" });
    second.restore();
    second.type({ customer: "Beta" });
    expect(stored()).toEqual(["Alpha", "Beta"]);
    second.drafts.clear();
    const third = open();
    third.restore();
    expect(third.values()).toEqual({ customer: "Alpha", notes: "typed after that" });
  });

  it("only offers what belongs there", () => {
    const { storage, open } = browser();
    for (const key of ["new#1", "new:from:4#1", "new:from:42#1", "new:customer:globex#1", "edit:7:100#1", "edit:70:100#1"]) {
      writeDraft(storage, `qs:draft:${key}`, { title: key }, 5);
    }
    expect(open().offered).toEqual(["new#1"]);
    expect(open({ key: "qs:draft:new:from:4" }).offered).toEqual(["new:from:4#1"]);
    expect(open({ key: "qs:draft:new:customer:globex" }).offered).toEqual(["new:customer:globex#1"]);
    expect(open({ key: "qs:draft:edit:7:200", versionsPrefix: "qs:draft:edit:7:" }).offered).toEqual(["edit:7:100#1"]);
  });

  it("discards just the one that was offered, and not when it was gone on with elsewhere", () => {
    const { open, stored } = browser();
    const alpha = open();
    alpha.type({ customer: "Alpha" });
    open().type({ customer: "Beta" });
    const form = open();
    expect(form.offered).toEqual(["Beta", "Alpha"]);
    form.discard(0);
    expect(stored()).toEqual(["Alpha"]);
    alpha.type({ notes: "more" });
    form.discard(1);
    expect(stored()).toEqual(["Alpha"]);
  });

  it("stores nothing when nothing was typed, and deletes what says nothing new", () => {
    const { storage, open, stored } = browser();
    const form = open({ initial: { notes: "Default notes" } });
    expect(form.type({ customer: "A" })).toBe("saved");
    expect(form.type({ customer: "" })).toBe("unchanged");
    expect(stored()).toEqual([]);
    // Saved after all, though the answer got lost: another change would make it look unsaved.
    writeDraft(storage, "qs:draft:edit:7:100#1", { title: "Typed" }, 5);
    expect(open({ key: "qs:draft:edit:7:200", versionsPrefix: "qs:draft:edit:7:", initial: { title: "Typed " } }).offered).toEqual([]);
    expect(stored()).toEqual([]);
  });

  it("deletes drafts nobody has come back to for 30 days, but not the ones of this form", () => {
    const { open, stored, later } = browser();
    open({ key: "qs:draft:new:from:4" }).type({ customer: "Old copy" });
    open().type({ customer: "Old quote" });
    later(DRAFT_MAX_AGE_MS + 10);
    expect(open().offered).toEqual(["Old quote"]);
    expect(stored()).toEqual(["Old quote"]);
  });

  it("does without storage, and reports what could not be stored", () => {
    const { open } = browser(undefined);
    const form = open({ getStorage: () => null });
    expect(form.type({ customer: "A" })).toBe("failed");
    expect(form.offered).toEqual([]);
    const small = new MemoryStorage();
    small.quota = 5;
    expect(open({ getStorage: () => small }).type({ customer: "A" })).toBe("failed");
  });
});

describe("restoring a draft into a form that was typed into", () => {
  it("keeps what would be lost as a draft of its own", () => {
    const { open, stored } = browser();
    open().type({ customer: "Alpha", notes: "agreed" });
    const form = open();
    form.type({ customer: "Beta" });
    expect(form.restore()).toBe(true);
    expect(form.values()).toEqual({ customer: "Alpha", notes: "agreed" });
    expect(stored()).toEqual(["Alpha", "Beta"]);
    form.drafts.clear();
    expect(open().offered).toEqual(["Beta"]);
  });

  it("does not lose it either when storage is full", () => {
    const storage = new MemoryStorage();
    const { open, stored } = browser(storage);
    open().type({ customer: "Alpha" });
    const form = open();
    storage.quota = 1;
    form.restore();
    expect(form.values()).toEqual({ customer: "Alpha" });
    // What was offered stays where it is.
    expect(stored()).toEqual(["Alpha"]);
  });

  it("makes no fuss about the first letters of the same", () => {
    const { open, stored } = browser();
    open().type({ customer: "Alpha Ltd", items: [{ name: "Screws", price: "1200" }] });
    const form = open();
    form.type({ customer: "al", items: [{ name: "Scr", price: "12" }] });
    expect(form.restore()).toBe(false);
    expect(form.values().customer).toBe("Alpha Ltd");
    expect(stored()).toEqual(["Alpha Ltd"]);
  });
});

describe("hasTyped", () => {
  const start = { title: "", terms: "Net 30", items: [{ name: "", quantity: 1 }] };
  it("is about what was changed only", () => {
    expect(hasTyped({ title: "x" }, start, start)).toBe(true);
    expect(hasTyped({ ...start, title: "Kitchen" }, { ...start, title: "Kit" }, start)).toBe(true);
    expect(hasTyped({ ...start, title: "Kitchen" }, { ...start, title: "Bath" }, start)).toBe(false);
    expect(hasTyped({ ...start, title: "Kitchen" }, { ...start, terms: "Net 60" }, start)).toBe(false);
    expect(hasTyped(start, { ...start, items: [{ name: "", quantity: "1.0" }] }, start)).toBe(true);
    expect(hasTyped({ ...start, items: [] }, { ...start, items: [{ name: "Door", quantity: 1 }] }, start)).toBe(false);
    expect(hasTyped(start, { ...start, items: [...start.items, { name: "Door", quantity: 1 }] }, start)).toBe(false);
    // Taking something out is a change as well.
    expect(hasTyped({ ...start, title: "x" }, { ...start, terms: "" }, start)).toBe(false);
    expect(hasTyped({ ...start, terms: "" }, { ...start, terms: "" }, start)).toBe(true);
    expect(hasTyped({ ...start, title: "x" }, { ...start, items: [] }, start)).toBe(false);
  });
});

// The answer to a save can get lost, and the page be loaded again: the key tells the server that it is still
// the same record.
describe("the key that a new record is sent with", () => {
  const KEY = /^[0-9a-f]{32}$/;

  it("is one until the record is saved, whatever is changed in between", () => {
    const { open, storage, stored } = browser();
    const form = open();
    form.type({ title: "a" });
    const sentAs = () => readDraft(storage, form.drafts.key())?.sentAs;
    expect(sentAs()).toBeUndefined();
    const key = form.send();
    expect(key).toMatch(KEY);
    expect(sentAs()).toBe(key);
    form.type({ title: "b" });
    expect(sentAs()).toBe(key);
    expect(form.send()).toBe(key);
    form.drafts.clear();
    expect(stored()).toEqual([]);
  });

  it("goes with the draft that is restored", () => {
    const { open } = browser();
    const form = open();
    form.type({ title: "a" });
    const key = form.send();
    const again = form.reload();
    again.restore();
    again.type({ title: "b" });
    expect(again.send()).toBe(key);
    // A form that did not restore it is about something else.
    const other = open();
    other.type({ title: "a" });
    expect(other.send()).not.toBe(key);
  });

  // A copy of a quote was saved as it is, but the answer got lost. The same copy again may be the page loaded
  // again, and with something changed it is one for another customer.
  it("stays for a form that was sent as it started, when its page is loaded again", () => {
    const { open } = browser();
    const form = open({ initial: { title: "copy" } });
    const key = form.send();
    const again = form.reload();
    expect(again.offered).toEqual([]);
    again.type({ title: "copy, changed" });
    expect(again.send()).toBe(key);
  });

  it("goes for the same started anew, unless something is changed", () => {
    const { open, stored } = browser();
    const copy = { initial: { title: "copy" } };
    const key = open(copy).send();

    const changed = open(copy);
    expect(changed.offered).toEqual([]);
    changed.type({ title: "copy" });
    changed.type({ title: "copy for another" });
    const second = changed.send();
    expect(second).toMatch(KEY);
    expect(second).not.toBe(key);
    // From here on it was sent by this form.
    changed.type({ title: "copy" });
    expect(changed.send()).toBe(second);
    changed.drafts.clear();

    // Whether the first one got through is still not known.
    const unchanged = open(copy);
    expect(unchanged.offered).toEqual([]);
    unchanged.type({ title: "copy for another" });
    unchanged.type({ title: "copy" });
    expect(unchanged.send()).toBe(key);
    // Now it is: one more copy is one more quote.
    unchanged.drafts.clear();
    expect(stored()).toEqual([]);
    expect(open(copy).send()).not.toBe(key);
  });

  it("is another one for another record", () => {
    const { open } = browser();
    const form = open();
    form.type({ title: "a" });
    const first = form.send();
    form.drafts.startOver();
    const second = form.send();
    expect(second).toMatch(KEY);
    expect(second).not.toBe(first);
  });

  it("does without storage", () => {
    const form = browser().open({ getStorage: () => null });
    const key = form.send();
    expect(key).toMatch(KEY);
    form.type({ title: "b" });
    expect(form.send()).toBe(key);
  });
});

describe("draftDiffers", () => {
  it("ignores key order, number-vs-string inputs, whitespace and empty fields", () => {
    const a = { b: 1, a: " x ", items: [{ quantity: 2, description: "" }], notes: undefined };
    const b = { a: "x", items: [{ quantity: "2" }], b: "1", notes: "" };
    expect(draftDiffers(a, b)).toBe(false);
    expect(draftDiffers(b, a)).toBe(false);
  });

  it("takes a number for the same however it was typed", () => {
    for (const typed of ["1250.50", "1,250.5", " 1250.5 "]) expect(draftDiffers({ price: typed }, { price: 1250.5 })).toBe(false);
    expect(draftDiffers({ price: "1250.55" }, { price: 1250.5 })).toBe(true);
    expect(draftDiffers({ price: "abc" }, { price: 1250.5 })).toBe(true);
    // A lone comma is read as a decimal one.
    expect(draftDiffers({ price: "12,5" }, { price: 125 })).toBe(true);
    expect(draftDiffers({ price: "12,5" }, { price: 12.5 })).toBe(false);
    // Cleared is not 0, and a phone number is no number.
    expect(draftDiffers({ price: "" }, { price: 0 })).toBe(true);
    expect(draftDiffers({ phone: "0912" }, { phone: "912" })).toBe(true);
    expect(draftDiffers({ title: "2.0" }, { title: "2" })).toBe(true);
  });

  it("notices real changes", () => {
    expect(draftDiffers({ items: [{ q: 1 }] }, { items: [{ q: 1 }, { q: 1 }] })).toBe(true);
    expect(draftDiffers({ isTaxable: true }, { isTaxable: false })).toBe(true);
    expect(draftDiffers({ a: "x" }, { a: "y" })).toBe(true);
    expect(draftDiffers({ a: "x", items: [] }, { a: "x", items: [{ q: 1 }] })).toBe(true);
    expect(draftDiffers({ a: { b: 1 } }, { a: undefined })).toBe(true);
  });
});

describe("createDraftStatusStore", () => {
  it("notifies only on change", () => {
    const store = createDraftStatusStore();
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);
    expect(store.get()).toEqual({ status: "idle", savedAt: null });
    store.set({ status: "pending", savedAt: null });
    store.set({ status: "pending", savedAt: null });
    store.set({ status: "saved", savedAt: 5 });
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    store.set({ status: "error", savedAt: null });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.get().status).toBe("error");
  });
});
