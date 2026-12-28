// Pure helpers behind the editor's "changed elsewhere" flow (optimistic
// concurrency, actions/update-quote.ts): what updateQuote is told about the
// version, and how unsaved edits survive "Reload latest".
import { draftDiffers, type StoredDraft } from "@/hooks/use-form-draft";
import type { QuoteFormValues, QuoteItemFormValues } from "@/lib/schemas/quote";
import {
  FORM_FIELDS,
  ITEM_FIELDS,
  SECTION_FIELDS,
  SECTION_IDS,
  type FormFieldName,
  type SectionId,
} from "./form-model";

/**
 * updateQuote's third argument: the version the editor loaded (the save is
 * refused with CONFLICT if the quote changed since), or nothing for "Save
 * anyway", which overwrites whatever is stored.
 */
export function expectedVersionArg(
  version: number | null | undefined,
  { overwrite }: { overwrite: boolean }
): number | null | undefined {
  return overwrite ? undefined : version;
}

export type HeldDraft<T> = {
  quoteId: number;
  /** The version the edits were made against. */
  fromVersion: number | null;
  draft: StoredDraft<T>;
  /** The new editor has them: the old one's own draft is no longer needed. */
  onTaken?: () => void;
};

export type DraftCarrier<T> = {
  /** "Reload latest": park the user's edits before the page refreshes. */
  hold(entry: HeldDraft<T>): void;
  /**
   * The edits parked for this quote, once an editor for another (newer)
   * version of it mounts; null for the editor that parked them.
   */
  peek(quoteId: number, version: number | null): StoredDraft<T> | null;
  /** The new editor has stored them as its own draft. */
  release(draft: StoredDraft<T>): void;
};

/**
 * Hands unsaved edits from the editor that hit a conflict to the one that
 * replaces it after the refresh. That one stores them under its own draft key
 * and offers "Restore draft", so reloading never loses what was typed, also
 * where there is no storage to find the old version's draft in.
 */
export function createDraftCarrier<T>(): DraftCarrier<T> {
  let held: HeldDraft<T> | null = null;
  return {
    hold(entry) {
      held = entry;
    },
    peek(quoteId, version) {
      return held && held.quoteId === quoteId && held.fromVersion !== version ? held.draft : null;
    },
    release(draft) {
      if (held?.draft !== draft) return;
      held.onTaken?.();
      held = null;
    },
  };
}

/** Fields that go together once the first of them is another one: a contact is of a company, a price in a currency. */
const TOGETHER: readonly (readonly FormFieldName[])[] = [
  SECTION_FIELDS.customer,
  ["currency", "items", "discountType", "discountValue", "otherFees"],
  ["discountType", "discountValue"],
];

type Versions = { base: QuoteFormValues; typed: QuoteFormValues; latest: QuoteFormValues };

/** The items as typed, with what was changed since in the lines and cells that were left alone. */
function itemsOntoLatest({ base, typed, latest }: Versions): QuoteItemFormValues[] {
  if (!draftDiffers(latest.items, base.items)) return typed.items;
  // The same product in two sizes: they may have changed places.
  const isRepeated = new Set(base.items.map(({ productName }) => productName)).size < base.items.length;
  const isSame = (items: QuoteItemFormValues[]) =>
    items.length === base.items.length &&
    items.every(
      ({ productName, description }, index) =>
        !draftDiffers(productName, base.items[index].productName) &&
        !(isRepeated && draftDiffers(description, base.items[index].description))
    );
  if (!isSame(typed.items) || !isSame(latest.items)) return typed.items;
  return latest.items.map((item, index) => {
    const changed = ITEM_FIELDS.filter((field) => draftDiffers(typed.items[index][field], base.items[index][field]));
    return { ...item, ...Object.fromEntries(changed.map((field) => [field, typed.items[index][field]])) };
  });
}

/**
 * What was typed into an older version of a quote, on the latest one: only the
 * fields that were changed replace what is there now. Where both changed the
 * same, what was typed stands, and `both` says in which sections to check it.
 */
export function ontoLatest(versions: Versions): { values: QuoteFormValues; both: SectionId[] } {
  const { base, typed, latest } = versions;
  const isTyped = (field: FormFieldName) => draftDiffers(typed[field], base[field]);
  const isNew = (field: FormFieldName) => draftDiffers(latest[field], base[field]);
  const together = TOGETHER.filter(([first]) => isTyped(first) || isNew(first));
  const values = { ...latest };
  const both = new Set<FormFieldName>();
  for (const field of FORM_FIELDS) {
    const group = together.find((fields) => fields.includes(field)) ?? [field];
    if (!group.some(isTyped)) continue;
    if (isNew(field) && draftDiffers(typed[field], latest[field])) both.add(field);
    Object.assign(values, { [field]: field === "items" && group.length === 1 ? itemsOntoLatest(versions) : typed[field] });
  }
  return { values, both: SECTION_IDS.filter((id) => SECTION_FIELDS[id].some((field) => both.has(field))) };
}
