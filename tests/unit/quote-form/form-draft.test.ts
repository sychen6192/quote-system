import {
  createDraftStatusStore,
  createDraftWriter,
  draftDiffers,
  pruneDrafts,
  readDraft,
  removeDraft,
  writeDraft,
  type DraftStorage,
} from "@/hooks/use-form-draft";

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
    expect(() => pruneDrafts(broken, "p", "k")).not.toThrow();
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

  it("prunes other versions of the same record only", () => {
    const storage = new MemoryStorage();
    for (const key of [
      "qs:draft:edit:7:100",
      "qs:draft:edit:7:200",
      "qs:draft:edit:70:100",
      "qs:draft:new",
    ]) {
      storage.setItem(key, "{}");
    }
    pruneDrafts(storage, "qs:draft:edit:7:", "qs:draft:edit:7:200");
    expect([...storage.map.keys()].sort()).toEqual(
      ["qs:draft:edit:7:200", "qs:draft:edit:70:100", "qs:draft:new"].sort()
    );
  });
});

describe("pruneDrafts with an age limit", () => {
  it("removes only drafts saved before the cut-off (and unreadable ones)", () => {
    const storage = new MemoryStorage();
    writeDraft(storage, "qs:draft:new:from:4", { a: 1 }, 100);
    writeDraft(storage, "qs:draft:new:customer:globex", { a: 1 }, 5_000);
    storage.setItem("qs:draft:new:from:9", "not json");
    writeDraft(storage, "qs:draft:new", { a: 1 }, 1);
    pruneDrafts(storage, "qs:draft:new:", "qs:draft:new:from:4", { savedBefore: 1_000 });
    expect([...storage.map.keys()].sort()).toEqual(
      ["qs:draft:new", "qs:draft:new:customer:globex", "qs:draft:new:from:4"].sort()
    );
  });
});

describe("createDraftWriter", () => {
  // Opening Duplicate offers the older draft; saving the duplicate must not
  // delete a draft this form never wrote.
  it("clear() leaves a draft it did not write untouched", () => {
    const storage = new MemoryStorage();
    writeDraft(storage, "qs:draft:new", { companyName: "Half-done Customer" }, 1);
    const writer = createDraftWriter("qs:draft:new", () => storage);
    writer.clear();
    expect(readDraft(storage, "qs:draft:new")?.values).toEqual({ companyName: "Half-done Customer" });
  });

  it("clear() removes the draft once this form has written it", () => {
    const storage = new MemoryStorage();
    const writer = createDraftWriter<{ a: number }>("k", () => storage);
    expect(writer.write({ a: 1 }, 5)).toBe(true);
    writer.clear();
    expect(readDraft(storage, "k")).toBeNull();
  });

  it("clear() removes a draft that was restored into this form", () => {
    const storage = new MemoryStorage();
    writeDraft(storage, "k", { a: 1 }, 1);
    const writer = createDraftWriter("k", () => storage);
    writer.adopt(readDraft(storage, "k")!);
    writer.clear();
    expect(readDraft(storage, "k")).toBeNull();
  });

  it("keeps the version that was typed into with the draft", () => {
    const storage = new MemoryStorage();
    createDraftWriter<{ a: number }>("k", () => storage, { a: 0 }).write({ a: 1 }, 5);
    expect(readDraft(storage, "k")).toEqual({ version: 1, savedAt: 5, values: { a: 1 }, base: { a: 0 } });
  });

  it("a failed write does not take ownership", () => {
    const storage = new MemoryStorage();
    writeDraft(storage, "k", { a: "older" }, 1);
    storage.quota = 5;
    const writer = createDraftWriter("k", () => storage);
    expect(writer.write({ a: "newer and too long" }, 2)).toBe(false);
    writer.clear();
    expect(readDraft(storage, "k")).not.toBeNull();
  });
});

// The answer to a save can get lost, and the page be loaded again: the key tells the server that it is still
// the same record.
describe("createDraftWriter: send()", () => {
  const KEY = /^[0-9a-f]{32}$/;

  it("uses one key until the record is saved, whatever is changed in between", () => {
    const storage = new MemoryStorage();
    const writer = createDraftWriter<{ a: number }>("k", () => storage);
    writer.write({ a: 1 }, 1);
    expect(readDraft(storage, "k")?.sentAs).toBeUndefined();
    const key = writer.send({ a: 1 }, 2);
    expect(key).toMatch(KEY);
    expect(readDraft(storage, "k")).toEqual({ version: 1, savedAt: 2, values: { a: 1 }, sentAs: key });
    writer.write({ a: 2 }, 3);
    expect(readDraft(storage, "k")).toEqual({ version: 1, savedAt: 3, values: { a: 2 }, sentAs: key });
    expect(writer.send({ a: 2 }, 4)).toBe(key);
    writer.clear();
    expect(readDraft(storage, "k")).toBeNull();
  });

  it("goes on with the key of the draft that was restored", () => {
    const storage = new MemoryStorage();
    const key = createDraftWriter<{ a: number }>("k", () => storage).send({ a: 1 }, 1);
    const reloaded = createDraftWriter<{ a: number }>("k", () => storage);
    reloaded.adopt(readDraft<{ a: number }>(storage, "k")!);
    expect(reloaded.send({ a: 2 }, 2)).toBe(key);
  });

  // A copy of a quote was saved as it is, but the answer got lost. The same copy again may be the page loaded
  // again, and with something changed it is one for another customer.
  it("goes on with the key of a draft that the form starts like, until something is changed", () => {
    const storage = new MemoryStorage();
    const writer = () => createDraftWriter<{ a: number }>("k", () => storage);
    const key = writer().send({ a: 1 }, 1);
    const adopting = () => {
      const adopted = writer();
      adopted.adopt(readDraft<{ a: number }>(storage, "k")!, { untilChanged: true });
      return adopted;
    };
    expect(adopting().send({ a: 1 }, 2)).toBe(key);

    const changed = adopting();
    changed.write({ a: 2 }, 3);
    expect(readDraft(storage, "k")?.sentAs).toBeUndefined();
    changed.write({ a: 1 }, 4);
    expect(readDraft(storage, "k")?.sentAs).toBe(key);
    const second = changed.send({ a: 2 }, 5);
    expect(second).toMatch(KEY);
    expect(second).not.toBe(key);
    // From here on it was sent by this form.
    expect(changed.send({ a: 3 }, 6)).toBe(second);
    changed.clear();
    expect(readDraft(storage, "k")).toBeNull();
  });

  it("takes a new key for another record, also after a draft that was never sent was restored", () => {
    const storage = new MemoryStorage();
    const writer = createDraftWriter<{ a: number }>("k", () => storage);
    const first = writer.send({ a: 1 }, 1);
    writer.startOver();
    const second = writer.send({ a: 1 }, 2);
    expect(second).toMatch(KEY);
    expect(second).not.toBe(first);
    expect(readDraft(storage, "k")?.sentAs).toBe(second);
    writer.adopt({ version: 1, savedAt: 1, values: { a: 3 } });
    expect([first, second]).not.toContain(writer.send({ a: 3 }, 3));
  });

  it("leaves a draft that was merely offered", () => {
    const storage = new MemoryStorage();
    writeDraft(storage, "k", { a: "half-done" }, 1);
    const writer = createDraftWriter("k", () => storage);
    const key = writer.send({ a: "a duplicate, saved as it is" }, 2);
    writer.clear();
    expect(readDraft(storage, "k")?.values).toEqual({ a: "half-done" });
    expect(writer.send({ a: "a duplicate, saved as it is" }, 3)).toBe(key);
  });

  it("does without storage", () => {
    const writer = createDraftWriter("k", () => null);
    const key = writer.send({ a: 1 }, 1);
    expect(key).toMatch(KEY);
    expect(writer.send({ a: 2 }, 2)).toBe(key);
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
