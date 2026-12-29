// Pure, client-safe helpers behind the quote editor: section bookkeeping,
// live totals and error-path mapping. No React, so they are unit-tested
// directly and also importable from server pages.
import { addDaysIso, daysUntil, isIsoDate } from "@/lib/dates";
import { lenientNumber, toNumberOrNaN } from "@/lib/decimal-input";
import { DRAFT_PREFIX } from "@/lib/form-drafts";
import {
  calculateQuoteFinancials,
  toBasisPoints,
  toCents,
  type QuoteFinancials,
} from "@/lib/money";
import type { QuoteFormValues, QuoteItemFormValues } from "@/lib/schemas/quote";

export const SECTION_IDS = ["customer", "details", "items", "totals", "terms"] as const;
export type SectionId = (typeof SECTION_IDS)[number];

/**
 * complete: everything required is filled · error: a field has an error ·
 * incomplete: something required is missing · optional: nothing required
 * and nothing filled yet.
 */
export type SectionState = "complete" | "error" | "incomplete" | "optional";

export const FORM_FIELDS = [
  "companyName",
  "contactPerson",
  "email",
  "phone",
  "vatNumber",
  "address",
  "title",
  "salesperson",
  "issuedDate",
  "validUntil",
  "currency",
  "items",
  "taxRate",
  "discountType",
  "discountValue",
  "otherFees",
  "paymentMethod",
  "shippingMethod",
  "shippingDate",
  "notes",
  "terms",
] as const satisfies readonly (keyof QuoteFormValues)[];
export type FormFieldName = (typeof FORM_FIELDS)[number];

export const ITEM_FIELDS = [
  "productName",
  "description",
  "unit",
  "quantity",
  "unitPrice",
  "isTaxable",
] as const satisfies readonly (keyof QuoteItemFormValues)[];

export const SECTION_FIELDS: Record<SectionId, readonly FormFieldName[]> = {
  customer: ["companyName", "contactPerson", "email", "phone", "vatNumber", "address"],
  details: ["title", "salesperson", "issuedDate", "validUntil"],
  items: ["currency", "items"],
  totals: ["taxRate", "discountType", "discountValue", "otherFees"],
  terms: ["paymentMethod", "shippingMethod", "shippingDate", "notes", "terms"],
};

export function sectionDomId(id: SectionId): string {
  return `section-${id}`;
}

/** "items.2.quantity" → "items"; null for paths outside the form. */
export function sectionForPath(path: string): SectionId | null {
  const head = path.split(".")[0];
  for (const id of SECTION_IDS) {
    if ((SECTION_FIELDS[id] as readonly string[]).includes(head)) return id;
  }
  return null;
}

/** The fields the section index watches (a narrow useWatch, not the whole form). */
export const SECTION_WATCH_FIELDS = [
  "companyName",
  "salesperson",
  "issuedDate",
  "validUntil",
  "items",
  "taxRate",
  "paymentMethod",
  "shippingMethod",
  "shippingDate",
  "notes",
  "terms",
] as const satisfies readonly FormFieldName[];

export type SectionInputs = Partial<
  Pick<QuoteFormValues, (typeof SECTION_WATCH_FIELDS)[number]>
>;

function filled(value: unknown): boolean {
  if (typeof value === "string") return value.trim() !== "";
  if (typeof value === "number") return Number.isFinite(value);
  return value !== undefined && value !== null;
}

function itemComplete(item: Partial<QuoteItemFormValues> | undefined): boolean {
  if (!item) return false;
  const quantity = toNumberOrNaN(item.quantity);
  const price = toNumberOrNaN(item.unitPrice);
  return filled(item.productName) && quantity > 0 && price >= 0;
}

export function sectionStates(
  values: SectionInputs,
  errorPaths: readonly string[]
): Record<SectionId, SectionState> {
  const withErrors = new Set(
    errorPaths.map(sectionForPath).filter((id): id is SectionId => id !== null)
  );
  const items = Array.isArray(values.items) ? values.items : [];
  const complete: Record<Exclude<SectionId, "terms">, boolean> = {
    customer: filled(values.companyName),
    details:
      filled(values.salesperson) &&
      isIsoDate(values.issuedDate) &&
      isIsoDate(values.validUntil),
    items: items.length > 0 && items.every(itemComplete),
    totals: Number.isFinite(toNumberOrNaN(values.taxRate)),
  };
  const termsStarted = (
    ["paymentMethod", "shippingMethod", "shippingDate", "notes", "terms"] as const
  ).some((field) => filled(values[field]));

  const state = (id: SectionId): SectionState => {
    if (withErrors.has(id)) return "error";
    if (id === "terms") return termsStarted ? "complete" : "optional";
    return complete[id] ? "complete" : "incomplete";
  };
  return Object.fromEntries(SECTION_IDS.map((id) => [id, state(id)])) as Record<
    SectionId,
    SectionState
  >;
}

/**
 * RHF's nested errors object → dotted paths ("items.1.quantity"). An array's
 * own error (`items.root`) is reported as the array path. `ref` holds DOM
 * nodes and is never walked.
 */
export function collectErrorPaths(errors: unknown): string[] {
  const out = new Set<string>();
  const walk = (node: unknown, path: string, depth: number) => {
    if (!node || typeof node !== "object" || depth > 6) return;
    const record = node as Record<string, unknown>;
    if (path && (typeof record.message === "string" || typeof record.type === "string")) {
      out.add(path);
    }
    for (const [key, child] of Object.entries(record)) {
      if (key === "ref" || key === "message" || key === "type" || key === "types") continue;
      if (key === "root") walk(child, path, depth + 1);
      else walk(child, path ? `${path}.${key}` : key, depth + 1);
    }
  };
  walk(errors, "", 0);
  return [...out];
}

/**
 * The same conversions as quoteRecordValues on the server (cents, basis
 * points), applied to whatever the form holds while typing. Pass the
 * currency's unit step so the figures are rounded as they will be saved.
 */
export function formTotals(
  values: Partial<
    Pick<QuoteFormValues, "items" | "taxRate" | "discountType" | "discountValue" | "otherFees">
  >,
  { minorUnitStep }: { minorUnitStep?: number } = {}
): QuoteFinancials {
  const items = (values.items ?? []).map((item) => ({
    quantity: lenientNumber(item?.quantity),
    unitPrice: toCents(lenientNumber(item?.unitPrice)),
    isTaxable: item?.isTaxable ?? true,
  }));
  const percent = values.discountType === "percent";
  const discountValue = lenientNumber(values.discountValue);
  return calculateQuoteFinancials(items, {
    taxRateBp: toBasisPoints(lenientNumber(values.taxRate)),
    discount: {
      type: percent ? "percent" : "amount",
      value: percent ? toBasisPoints(discountValue) : toCents(discountValue),
    },
    otherFees: toCents(lenientNumber(values.otherFees)),
    minorUnitStep,
  });
}

/** Whether any price or other amount (not just a percentage) has been typed. */
export function hasPrices(
  values: Partial<Pick<QuoteFormValues, "items" | "discountType" | "discountValue" | "otherFees">>
): boolean {
  return (
    (values.items ?? []).some((item) => lenientNumber(item?.unitPrice) > 0) ||
    lenientNumber(values.otherFees) > 0 ||
    (values.discountType !== "percent" && lenientNumber(values.discountValue) > 0)
  );
}

/**
 * "NT$1,234,567.50" → ["NT$1,", "234,", "567.", "50"]: the places a long
 * amount may wrap (after a group or decimal separator, never inside a group).
 */
export function moneyBreakParts(formatted: string): string[] {
  return formatted.split(/(?<=[,.'\u2019\u00a0\u202f])(?=\d)/);
}

export function emptyItem(): QuoteItemFormValues {
  return {
    productName: "",
    description: "",
    unit: "",
    quantity: 1,
    unitPrice: "",
    isTaxable: true,
  };
}

function isBlankText(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}

/** Untouched since emptyItem(): no text, no price, the default quantity of 1. */
export function isBlankItem(item: Partial<QuoteItemFormValues> | null | undefined): boolean {
  if (!item) return true;
  const defaultQuantity = isBlankText(item.quantity) || toNumberOrNaN(item.quantity) === 1;
  return (
    isBlankText(item.productName) &&
    isBlankText(item.description) &&
    isBlankText(item.unit) &&
    isBlankText(item.unitPrice) &&
    defaultQuantity
  );
}

/**
 * Indexes of the untouched rows at the end of the list (e.g. added by Enter
 * in the last price field), highest first so they can be removed in order.
 * The first row always stays, so an empty quote still says "add an item".
 */
export function trailingBlankItemIndexes(
  items: readonly (Partial<QuoteItemFormValues> | null | undefined)[] | null | undefined
): number[] {
  const list = items ?? [];
  const indexes: number[] = [];
  for (let index = list.length - 1; index > 0 && isBlankItem(list[index]); index--) {
    indexes.push(index);
  }
  return indexes;
}

export const VALIDITY_PRESET_DAYS = [7, 14, 30, 60] as const;

/** Ten years: beyond that the two dates are not a validity period. */
const MAX_VALIDITY_DAYS = 3660;

/** A complete calendar date; a year still being typed ("0002-…", "0202-…") is not. */
export function isSettledDate(value: unknown): value is string {
  return isIsoDate(value) && value >= "1900-01-01";
}

/**
 * The valid-until date after the quote date moves from `previousIssued` to
 * `nextIssued`: the same number of days later as before, so a 30-day quote
 * stays a 30-day quote. Null when there is nothing sensible to carry over.
 */
export function shiftValidUntil(
  previousIssued: unknown,
  nextIssued: unknown,
  validUntil: unknown
): string | null {
  if (!isSettledDate(previousIssued) || !isSettledDate(nextIssued) || !isSettledDate(validUntil)) {
    return null;
  }
  if (previousIssued === nextIssued) return null;
  const days = daysUntil(validUntil, previousIssued);
  if (days < 0 || days > MAX_VALIDITY_DAYS) return null;
  return addDaysIso(nextIssued, days);
}

const ITEM_PATH = /^items\.(\d+)\.([A-Za-z]+)$/;

/** A form path the editor can focus, or null. */
export function isFormPath(path: string): boolean {
  const item = ITEM_PATH.exec(path);
  if (item) return (ITEM_FIELDS as readonly string[]).includes(item[2]);
  return (FORM_FIELDS as readonly string[]).includes(path);
}

const PREVIEW_ALIASES: Record<string, string> = {
  "customer.companyName": "companyName",
  "customer.contactPerson": "contactPerson",
  "customer.email": "email",
  "customer.phone": "phone",
  "customer.address": "address",
  "customer.vatNumber": "vatNumber",
  paymentTerms: "paymentMethod",
  deliveryMethod: "shippingMethod",
  deliveryDate: "shippingDate",
  discount: "discountValue",
  "discount.value": "discountValue",
  "discount.type": "discountValue",
  "totals.discount": "discountValue",
  "totals.tax": "taxRate",
  "totals.taxBase": "taxRate",
  "totals.otherFees": "otherFees",
  "totals.subtotal": "items.0.unitPrice",
  customer: "companyName",
  // The document's "no items yet" placeholder.
  items: "items.0.productName",
};

/**
 * Click-to-edit: the document reports a field path (form paths, or QuoteView
 * paths such as "customer.email" / "items.2.amount"); map it to the input
 * that produces it.
 */
export function previewFieldToFormPath(field: string): string | null {
  const path = field.trim();
  if (!path) return null;
  const alias = PREVIEW_ALIASES[path];
  if (alias) return alias;
  const item = ITEM_PATH.exec(path);
  if (item) {
    const [, index, key] = item;
    if (key === "amount") return `items.${index}.unitPrice`;
    return (ITEM_FIELDS as readonly string[]).includes(key) ? path : `items.${index}.productName`;
  }
  if (/^items\.\d+$/.test(path)) return `${path}.productName`;
  return isFormPath(path) ? path : null;
}

/**
 * Server VALIDATION fieldErrors (dotted paths → message keys) → setError
 * calls. Array-level errors go to "items.root"; paths the form has no input
 * for (e.g. "id", "_form") come back as form-level messages.
 */
export function mapServerFieldErrors(
  fieldErrors: Record<string, readonly string[] | undefined>
): { fields: { path: string; message: string }[]; form: string[] } {
  const fields: { path: string; message: string }[] = [];
  const form: string[] = [];
  for (const [path, messages] of Object.entries(fieldErrors)) {
    const message = messages?.find((m) => typeof m === "string" && m !== "");
    if (!message) continue;
    if (path === "items") fields.push({ path: "items.root", message });
    else if (isFormPath(path)) fields.push({ path, message });
    else form.push(message);
  }
  return { fields, form };
}

const NEW_QUOTE_DRAFT_KEY = `${DRAFT_PREFIX}new`;

export type QuoteDraftSource =
  | { id: number; updatedAt: Date | string | number | null | undefined }
  | { from: number }
  | { customer: string };

/**
 * What autosaved drafts are stored under (spec §10); each open form adds a
 * part of its own (lib/form-drafts.ts). A blank new quote, a duplicate of
 * quote N and a new quote for customer X only find their own.
 */
export function quoteDraftKey(source?: QuoteDraftSource | null): string {
  if (!source) return NEW_QUOTE_DRAFT_KEY;
  if ("from" in source) return `${NEW_QUOTE_DRAFT_KEY}:from:${source.from}`;
  if ("customer" in source) {
    const name = source.customer.trim().toLowerCase();
    return name ? `${NEW_QUOTE_DRAFT_KEY}:customer:${encodeURIComponent(name)}` : NEW_QUOTE_DRAFT_KEY;
  }
  const edit = source;
  const stamp =
    edit.updatedAt instanceof Date
      ? edit.updatedAt.getTime()
      : typeof edit.updatedAt === "number"
        ? edit.updatedAt
        : typeof edit.updatedAt === "string"
          ? Date.parse(edit.updatedAt) || 0
          : 0;
  return `${quoteDraftPrefix(edit.id)}${stamp}`;
}

/** What to call an unfinished new quote: the customer, else what it is about; "" when nothing says. */
export function nameOfDraft({ companyName, title, items }: QuoteFormValues): string {
  return [companyName, title, items?.[0]?.productName].map((text) => text?.trim()).find(Boolean) ?? "";
}

/** Every draft of one saved quote, whatever its updatedAt. */
export function quoteDraftPrefix(id: number): string {
  return `${DRAFT_PREFIX}edit:${id}:`;
}

/**
 * The version an editor sends with updateQuote (optimistic concurrency): the
 * quote's updatedAt as loaded, in epoch ms; null for a quote never edited
 * since it was created (or an unreadable value, which the server then reports
 * as a conflict rather than overwriting).
 */
export function quoteVersion(updatedAt: Date | string | number | null | undefined): number | null {
  const ms =
    updatedAt instanceof Date
      ? updatedAt.getTime()
      : typeof updatedAt === "number"
        ? updatedAt
        : typeof updatedAt === "string"
          ? Date.parse(updatedAt)
          : NaN;
  return Number.isFinite(ms) ? ms : null;
}
