import {
  collectErrorPaths,
  emptyItem,
  formTotals,
  hasPrices,
  isFormPath,
  mapServerFieldErrors,
  moneyBreakParts,
  nameOfDraft,
  previewFieldToFormPath,
  quoteDraftKey,
  quoteDraftPrefix,
  sectionForPath,
  sectionStates,
  shiftValidUntil,
  trailingBlankItemIndexes,
} from "@/components/quote-form/form-model";
import { quoteRecordValues } from "@/lib/quote-view";
import { quoteFormSchema, type QuoteFormValues } from "@/lib/schemas/quote";

const base: QuoteFormValues = {
  companyName: "宏達電子股份有限公司",
  contactPerson: "王小明",
  email: "",
  phone: "",
  address: "",
  vatNumber: "",
  title: "",
  salesperson: "陳業務",
  issuedDate: "2026-10-09",
  validUntil: "2026-11-08",
  paymentMethod: "",
  shippingMethod: "",
  shippingDate: "",
  taxRate: 5,
  discountType: "amount",
  discountValue: 0,
  otherFees: 0,
  items: [{ productName: "伺服器維護", quantity: 1, unitPrice: 12000, isTaxable: true }],
  notes: "",
  terms: "",
};

describe("formTotals", () => {
  it("matches what the server stores for the same input", () => {
    const values: QuoteFormValues = {
      ...base,
      taxRate: "5",
      discountType: "percent",
      discountValue: "10",
      otherFees: "350",
      items: [
        { productName: "A", quantity: "2.5", unitPrice: "1200.50", isTaxable: true },
        { productName: "B", quantity: "3", unitPrice: "999", isTaxable: false },
        { productName: "C", quantity: "0.145", unitPrice: "100", isTaxable: true },
      ],
    };
    const parsed = quoteFormSchema.parse(values);
    expect(formTotals(values)).toEqual(quoteRecordValues(parsed, { currency: "USD" }).totals);
  });

  it("treats half-typed values leniently", () => {
    const totals = formTotals({
      items: [
        { productName: "", quantity: "", unitPrice: "100" },
        { productName: "", quantity: "2", unitPrice: "abc" },
      ],
      taxRate: "",
    });
    expect(totals).toMatchObject({ subtotal: 0, tax: 0, total: 0 });
  });

  it("applies an amount discount in cents and clamps it to the subtotal", () => {
    const totals = formTotals({
      items: [{ productName: "A", quantity: 1, unitPrice: 1000 }],
      taxRate: 5,
      discountType: "amount",
      discountValue: 5000,
    });
    expect(totals.discount).toBe(100_000);
    expect(totals.total).toBe(0);
  });
});

describe("sections", () => {
  it("maps field paths to their section", () => {
    expect(sectionForPath("companyName")).toBe("customer");
    expect(sectionForPath("items.3.quantity")).toBe("items");
    expect(sectionForPath("items")).toBe("items");
    expect(sectionForPath("discountValue")).toBe("totals");
    expect(sectionForPath("shippingDate")).toBe("terms");
    expect(sectionForPath("_form")).toBeNull();
  });

  it("computes complete / incomplete / optional / error", () => {
    expect(sectionStates(base, [])).toEqual({
      customer: "complete",
      details: "complete",
      items: "complete",
      totals: "complete",
      terms: "optional",
    });
    const states = sectionStates(
      {
        ...base,
        companyName: " ",
        items: [{ productName: "A", quantity: "0", unitPrice: "1" }],
        notes: "Thanks",
      },
      ["validUntil"]
    );
    expect(states).toEqual({
      customer: "incomplete",
      details: "error",
      items: "incomplete",
      totals: "complete",
      terms: "complete",
    });
  });

  it("an empty item list is incomplete", () => {
    expect(sectionStates({ ...base, items: [] }, []).items).toBe("incomplete");
  });
});

describe("collectErrorPaths", () => {
  it("flattens nested RHF errors and skips refs", () => {
    const ref = { focus() {}, nested: { message: "not an error" } };
    const items: unknown[] = [];
    items[1] = { quantity: { type: "custom", message: "quantityPositive", ref } };
    Object.assign(items, { root: { type: "custom", message: "totalTooLarge" } });
    const paths = collectErrorPaths({
      companyName: { type: "custom", message: "required", ref },
      items,
    });
    expect(paths.sort()).toEqual(["companyName", "items", "items.1.quantity"]);
  });

  it("handles empty input", () => {
    expect(collectErrorPaths(undefined)).toEqual([]);
    expect(collectErrorPaths({})).toEqual([]);
  });
});

describe("previewFieldToFormPath", () => {
  it.each([
    ["customer.companyName", "companyName"],
    ["customer.vatNumber", "vatNumber"],
    ["companyName", "companyName"],
    ["items.2.productName", "items.2.productName"],
    ["items.2.amount", "items.2.unitPrice"],
    ["items.4", "items.4.productName"],
    ["items", "items.0.productName"],
    ["items.1.whatever", "items.1.productName"],
    ["paymentTerms", "paymentMethod"],
    ["deliveryMethod", "shippingMethod"],
    ["deliveryDate", "shippingDate"],
    ["totals.discount", "discountValue"],
    ["totals.tax", "taxRate"],
    ["notes", "notes"],
    ["quotationNumber", null],
    ["", null],
  ])("%p → %p", (input, expected) => {
    expect(previewFieldToFormPath(input)).toBe(expected);
  });
});

describe("mapServerFieldErrors", () => {
  it("splits field errors from form-level ones", () => {
    expect(
      mapServerFieldErrors({
        companyName: ["required"],
        "items.0.quantity": ["quantityPositive", "tooLarge"],
        items: ["totalTooLarge"],
        id: ["invalidId"],
        _form: ["invalidValue"],
        email: [],
        "items.0.bogus": ["required"],
      })
    ).toEqual({
      fields: [
        { path: "companyName", message: "required" },
        { path: "items.0.quantity", message: "quantityPositive" },
        { path: "items.root", message: "totalTooLarge" },
      ],
      form: ["invalidId", "invalidValue", "required"],
    });
  });

  it("knows the form paths", () => {
    expect(isFormPath("items.10.isTaxable")).toBe(true);
    expect(isFormPath("items.x.quantity")).toBe(false);
    expect(isFormPath("terms")).toBe(true);
    expect(isFormPath("customer")).toBe(false);
  });
});

describe("draft keys", () => {
  it("separates new drafts from each saved version of a quote", () => {
    expect(quoteDraftKey()).toBe("qs:draft:new");
    expect(quoteDraftKey({ id: 7, updatedAt: new Date(1_700_000_000_000) })).toBe(
      "qs:draft:edit:7:1700000000000"
    );
    expect(quoteDraftKey({ id: 7, updatedAt: null })).toBe("qs:draft:edit:7:0");
    expect(quoteDraftKey({ id: 7, updatedAt: "2026-10-09T00:00:00Z" })).toBe(
      `qs:draft:edit:7:${Date.parse("2026-10-09T00:00:00Z")}`
    );
    expect(quoteDraftKey({ id: 7, updatedAt: 5 }).startsWith(quoteDraftPrefix(7))).toBe(true);
  });
});

describe("draft keys of create forms", () => {
  // Each offers what was typed into its like, not into another customer's quote.
  it("gives a blank form, a duplicate and a customer-prefilled form distinct keys", () => {
    const keys = [
      quoteDraftKey(),
      quoteDraftKey({ from: 4 }),
      quoteDraftKey({ from: 5 }),
      quoteDraftKey({ customer: "Globex" }),
      quoteDraftKey({ customer: "Initech" }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(quoteDraftKey({ from: 4 })).toBe("qs:draft:new:from:4");
  });

  it("keys a customer by its directory identity (case and spaces ignored)", () => {
    expect(quoteDraftKey({ customer: " Globex " })).toBe(quoteDraftKey({ customer: "globex" }));
    expect(quoteDraftKey({ customer: "台積電" })).toBe(
      `qs:draft:new:customer:${encodeURIComponent("台積電")}`
    );
    expect(quoteDraftKey({ customer: "   " })).toBe(quoteDraftKey());
  });
});

describe("nameOfDraft", () => {
  const values = { companyName: "", title: "", items: [emptyItem()] } as unknown as QuoteFormValues;
  it("is the customer, else what the quote is about, else nothing", () => {
    expect(nameOfDraft({ ...values, companyName: " Alpha Ltd ", title: "Kitchen" })).toBe("Alpha Ltd");
    expect(nameOfDraft({ ...values, companyName: " ", title: "Kitchen" })).toBe("Kitchen");
    expect(nameOfDraft({ ...values, items: [{ ...emptyItem(), productName: "Door" }] })).toBe("Door");
    expect(nameOfDraft(values)).toBe("");
    // As it was stored: nobody knows by which version.
    expect(nameOfDraft({} as QuoteFormValues)).toBe("");
  });
});

describe("trailingBlankItemIndexes", () => {
  const blank = emptyItem();
  const filled = { ...emptyItem(), productName: "免費安裝", unitPrice: "0" };

  it("finds untouched rows at the end, highest index first", () => {
    expect(trailingBlankItemIndexes([filled, blank])).toEqual([1]);
    expect(trailingBlankItemIndexes([filled, blank, { ...blank, quantity: "1" }])).toEqual([2, 1]);
  });

  it("keeps a partly filled last row (it gets validation errors instead)", () => {
    expect(trailingBlankItemIndexes([filled, { ...blank, unitPrice: "100" }])).toEqual([]);
    expect(trailingBlankItemIndexes([filled, { ...blank, productName: "x" }])).toEqual([]);
    expect(trailingBlankItemIndexes([filled, { ...blank, quantity: 2 }])).toEqual([]);
    expect(trailingBlankItemIndexes([filled, { ...blank, description: "說明" }])).toEqual([]);
  });

  it("keeps blank rows in the middle and a single blank row", () => {
    expect(trailingBlankItemIndexes([filled, blank, filled])).toEqual([]);
    // "at least one item" still reports on an empty quote.
    expect(trailingBlankItemIndexes([blank])).toEqual([]);
    expect(trailingBlankItemIndexes([blank, blank])).toEqual([1]);
    expect(trailingBlankItemIndexes([])).toEqual([]);
    expect(trailingBlankItemIndexes(undefined)).toEqual([]);
  });

  it("treats whitespace as blank", () => {
    expect(trailingBlankItemIndexes([filled, { ...blank, productName: "  ", unitPrice: " " }])).toEqual([1]);
  });
});

describe("emptyItem", () => {
  it("is a fresh object each time", () => {
    const a = emptyItem();
    const b = emptyItem();
    expect(a).not.toBe(b);
    expect(a).toEqual({
      productName: "",
      description: "",
      unit: "",
      quantity: 1,
      unitPrice: "",
      isTaxable: true,
    });
  });
});

describe("hasPrices", () => {
  it("is false while no amount has been typed", () => {
    expect(hasPrices({})).toBe(false);
    expect(hasPrices({ items: [{ productName: "A", quantity: 2, unitPrice: "" }], otherFees: 0 })).toBe(false);
    expect(hasPrices({ items: [{ productName: "A", quantity: 2, unitPrice: "abc" }] })).toBe(false);
  });

  it("does not count a percentage: it means the same in every currency", () => {
    expect(hasPrices({ discountType: "percent", discountValue: 10 })).toBe(false);
  });

  it.each([
    ["a unit price", { items: [{ productName: "", quantity: "", unitPrice: "12.5" }] }],
    ["an amount discount", { discountType: "amount" as const, discountValue: "100" }],
    ["other fees", { otherFees: "1" }],
  ])("is true with %s", (_name, values) => {
    expect(hasPrices(values)).toBe(true);
  });
});

describe("moneyBreakParts", () => {
  it.each([
    ["$280,781", ["$280,", "781"]],
    ["NT$1,234,567.50", ["NT$1,", "234,", "567.", "50"]],
    ["1\u202f234\u00a0€", ["1\u202f", "234\u00a0€"]],
    ["CHF 1’234.50", ["CHF 1’", "234.", "50"]],
    ["$0", ["$0"]],
  ])("%p", (input, parts) => {
    expect(moneyBreakParts(input)).toEqual(parts);
    expect(moneyBreakParts(input).join("")).toBe(input);
  });
});

describe("shiftValidUntil", () => {
  it("keeps the validity period when the quote date moves", () => {
    expect(shiftValidUntil("2026-10-09", "2026-10-12", "2026-11-08")).toBe("2026-11-11");
    expect(shiftValidUntil("2026-10-09", "2026-10-01", "2026-11-08")).toBe("2026-10-31");
    // Across a month end and a leap day.
    expect(shiftValidUntil("2028-01-31", "2028-02-15", "2028-02-14")).toBe("2028-02-29");
    // Valid until the quote date itself: zero days stay zero days.
    expect(shiftValidUntil("2026-10-09", "2026-10-20", "2026-10-09")).toBe("2026-10-20");
  });

  it("leaves valid-until alone when there is no period to carry over", () => {
    expect(shiftValidUntil("2026-10-09", "2026-10-09", "2026-11-08")).toBeNull();
    expect(shiftValidUntil("", "2026-10-12", "2026-11-08")).toBeNull();
    expect(shiftValidUntil("2026-10-09", "2026-10-12", "")).toBeNull();
    // Valid-until before the quote date, or absurdly far away.
    expect(shiftValidUntil("2026-10-09", "2026-10-12", "2026-10-01")).toBeNull();
    expect(shiftValidUntil("2026-10-09", "2026-10-12", "2099-01-01")).toBeNull();
  });

  it("ignores the partial years a date field passes through while typing", () => {
    expect(shiftValidUntil("2026-10-09", "0202-10-09", "2026-11-08")).toBeNull();
    expect(shiftValidUntil("0202-10-09", "2027-10-09", "2026-11-08")).toBeNull();
  });
});
