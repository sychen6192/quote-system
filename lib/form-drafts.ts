// Adapted from Invoify (https://github.com/al1abb/invoify), MIT License, Copyright (c) 2023 Ali Abbasov.
//
// Drafts of long forms in localStorage (hooks/use-form-draft.ts writes them). A
// draft is a convenience, never a guarantee: every storage call is wrapped.
//
// Each open form has a draft of its own. So what was left half-done stays until
// it is saved, discarded or 30 days old, whatever is typed into another form.

import { toNumberOrNaN } from "@/lib/decimal-input"

export const DRAFT_VERSION = 1
/** localStorage prefix of every draft. */
export const DRAFT_PREFIX = "qs:draft:"
export const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

export type StoredDraft<T> = {
  version: typeof DRAFT_VERSION
  savedAt: number
  values: T
  /** The key it went to the server with. No answer came, so it may be saved there. */
  sentAs?: string
  /** Typed into an older version of the record than the one it is stored for. */
  outdated?: true
  /** The version of the record it was typed into. */
  base?: T
}

/** A draft, and what it is stored under. */
export type FoundDraft<T> = StoredDraft<T> & { key: string }

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem"> &
  Partial<Pick<Storage, "key" | "length">>

/** window.localStorage, or null where it is unavailable (SSR, blocked cookies). */
export function getDraftStorage(): DraftStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage
  } catch {
    return null
  }
}

export function readDraft<T>(storage: DraftStorage | null, key: string): StoredDraft<T> | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredDraft<T>> | null
    if (
      !parsed ||
      parsed.version !== DRAFT_VERSION ||
      typeof parsed.savedAt !== "number" ||
      !Number.isFinite(parsed.savedAt) ||
      typeof parsed.values !== "object" ||
      parsed.values === null
    ) {
      return null
    }
    return parsed as StoredDraft<T>
  } catch {
    return null
  }
}

/** false on quota errors, disabled storage or unserialisable values. */
export function writeDraft<T>(
  storage: DraftStorage | null,
  key: string,
  values: T,
  savedAt: number,
  { sentAs, outdated, base }: Pick<StoredDraft<T>, "sentAs" | "outdated" | "base"> = {}
): boolean {
  if (!storage) return false
  try {
    const draft: StoredDraft<T> = { version: DRAFT_VERSION, savedAt, values, sentAs, outdated, base }
    storage.setItem(key, JSON.stringify(draft))
    return true
  } catch {
    return false
  }
}

export function removeDraft(storage: DraftStorage | null, key: string): void {
  try {
    storage?.removeItem(key)
  } catch {
    // Nothing useful to do; the draft simply stays.
  }
}

function keysWith(storage: DraftStorage | null, prefix: string): string[] {
  const keys: string[] = []
  try {
    for (let i = 0; i < (storage?.length ?? 0); i++) {
      const key = storage?.key?.(i)
      if (key?.startsWith(prefix)) keys.push(key)
    }
  } catch {
    // Enumeration can throw when storage is blocked mid-session.
  }
  return keys
}

/** Removes the drafts saved before that time, and what is stored there but cannot be read. */
export function pruneDrafts(
  storage: DraftStorage | null,
  { savedBefore = Infinity, keep = () => false }: { savedBefore?: number; keep?: (key: string) => boolean } = {}
): void {
  for (const key of keysWith(storage, DRAFT_PREFIX)) {
    const draft = readDraft(storage, key)
    if (!draft || (draft.savedAt < savedBefore && !keep(key))) removeDraft(storage, key)
  }
}

/** 32 hex digits. crypto.randomUUID is not there on a plain http address. */
function randomKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

const plain = (value: unknown) => {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : ""
  return value ?? ""
}

/**
 * Whether two form snapshots say something else. Surrounding whitespace,
 * empty-vs-missing fields and how a number is typed ("1,250.50" for 1250.5)
 * don't count.
 */
export function draftDiffers(a: unknown, b: unknown): boolean {
  if (typeof a === "object" && typeof b === "object" && a !== null && b !== null) {
    if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return true
    const [x, y] = [a, b] as Record<string, unknown>[]
    return Object.keys({ ...x, ...y }).some((key) => draftDiffers(x[key], y[key]))
  }
  const [x, y] = [plain(a), plain(b)]
  // Fields hold text once they are typed into, and numbers as they were saved.
  if ((typeof a === "number" || typeof b === "number") && x !== "" && y !== "") {
    return toNumberOrNaN(x) !== toNumberOrNaN(y)
  }
  return x !== y
}

/** Whether `whole` has what was typed into a form that started as `start`, or more of it ("Alpha Ltd" for "Al"). */
export function hasTyped(whole: unknown, typed: unknown, start: unknown): boolean {
  if (!draftDiffers(typed, start) || !draftDiffers(typed, whole)) return true
  if (typeof typed === "object" && typed !== null) {
    const [all, some, before] = [whole ?? {}, typed, start ?? {}] as Record<string, unknown>[]
    return Object.keys({ ...before, ...some }).every((key) => hasTyped(all[key], some[key], before[key]))
  }
  const [all, some] = [whole, typed].map((value) => String(plain(value)).toLowerCase())
  return some !== "" && all.startsWith(some)
}

/** The key of the draft that belongs to this page: the browser keeps it when the page is loaded again, not when it is opened anew. */
export type PageMemory = { get(): string | undefined; set(key: string): void }

const HISTORY_FIELD = "draft"

const historyMemory: PageMemory = {
  get: () => (typeof window === "undefined" ? undefined : window.history.state?.[HISTORY_FIELD]),
  set(key) {
    try {
      window.history.replaceState({ ...window.history.state, [HISTORY_FIELD]: key }, "")
    } catch {
      // Then the page counts as opened anew.
    }
  },
}

export type FormDraftsOptions<T> = {
  /** What the drafts of this record are stored under, e.g. qs:draft:new. Each form adds a part of its own. */
  key: string
  /** What the form starts from. */
  initial: T
  /** Drafts whose key starts with this were typed into some version of the same record. */
  versionsPrefix?: string
  /** Edits from the form that this one replaces, in memory in case there is no storage. */
  handedOver?: FoundDraft<T> | null
  /** What a form has once a draft is restored into it. Without this, just what the draft has. */
  onto?: (draft: StoredDraft<T>, current: T) => T
  getStorage?: () => DraftStorage | null
  page?: PageMemory
}

export type FormDrafts<T> = {
  /** What this form's own draft is stored under. */
  key(): string
  /** What can be restored: this page's from before it was loaded again, then the newest first. */
  offers(): FoundDraft<T>[]
  /** Once, after offers(): takes over what this form goes on with, and deletes what is of no use any more. */
  begin(now: number): void
  /** Stores what the form has now, or nothing if that is what it started from. */
  write(values: T, savedAt: number): "saved" | "failed" | "unchanged"
  /**
   * Takes a draft over; `values` are what the form has from now on. What it had
   * before stays as another draft (`isKept`) if it would be lost.
   */
  restore(draft: FoundDraft<T>, current: T, now: number): { values: T; isKept: boolean }
  discard(draft: FoundDraft<T>): void
  /**
   * The key to send `values` with. It stays the same, also across a reload,
   * until the record is saved: the server may have done so without the answer
   * getting here.
   */
  send(values: T, savedAt: number): string
  /** What is sent from here on is another record. */
  startOver(): void
  /** Deletes this form's draft; those that were merely offered stay. */
  clear(): void
}

/** The drafts of one open form; without React, so that several can be tested side by side. */
export function createFormDrafts<T>({
  key,
  initial,
  versionsPrefix,
  handedOver = null,
  onto = ({ values }) => values,
  getStorage = getDraftStorage,
  page = historyMemory,
}: FormDraftsOptions<T>): FormDrafts<T> {
  const newKey = () => `${key}#${randomKey().slice(0, 8)}`
  const isCurrent = (stored: string) => stored === key || stored.startsWith(`${key}#`)
  const isOurs = (stored: string) => (versionsPrefix ? stored.startsWith(versionsPrefix) : isCurrent(stored))

  let own = newKey()
  // The key that this form's record was sent with.
  let sentAs: string | undefined
  // Another form was sent just as this one starts (a copy of the same quote).
  let sameSent: FoundDraft<T> | undefined
  const taken = handedOver && { ...handedOver, key: newKey(), outdated: true as const }

  const find = (): FoundDraft<T>[] => {
    const storage = getStorage()
    const found: FoundDraft<T>[] = []
    for (const stored of keysWith(storage, DRAFT_PREFIX)) {
      if (!isOurs(stored) || stored === own || stored === handedOver?.key) continue
      const draft = readDraft<T>(storage, stored)
      if (draft) found.push({ ...draft, key: stored, ...(isCurrent(stored) ? {} : { outdated: true as const }) })
    }
    if (taken && !found.some((draft) => draft.key === taken.key)) found.push(taken)
    const before = page.get()
    const isBefore = (draft: FoundDraft<T>) => Number(draft.key === before)
    return found.sort((a, b) => isBefore(b) - isBefore(a) || b.savedAt - a.savedAt)
  }
  const saysMore = (draft: FoundDraft<T>) => draftDiffers(onto(draft, initial), initial)

  const write = (values: T, savedAt: number) => {
    const storage = getStorage()
    if (!sentAs && !draftDiffers(values, initial)) {
      removeDraft(storage, own)
      return "unchanged"
    }
    if (!writeDraft(storage, own, values, savedAt, { sentAs, base: versionsPrefix ? initial : undefined })) return "failed"
    if (page.get() !== own) page.set(own)
    return "saved"
  }
  const discard = (draft: FoundDraft<T>) => {
    const storage = getStorage()
    // The form it is from may still be open in another tab, and have gone on.
    if (readDraft(storage, draft.key)?.savedAt === draft.savedAt) removeDraft(storage, draft.key)
  }

  return {
    key: () => own,
    offers: () => find().filter(saysMore),
    begin(now) {
      const storage = getStorage()
      if (handedOver && taken && writeDraft(storage, taken.key, taken.values, taken.savedAt, taken)) {
        removeDraft(storage, handedOver.key)
      }
      for (const draft of find()) {
        if (saysMore(draft)) continue
        if (!draft.sentAs) {
          discard(draft)
        } else if (draft.key === page.get()) {
          // The same page loaded again is about the same record, whatever is changed now.
          own = draft.key
          sentAs = draft.sentAs
        } else {
          sameSent ??= draft
        }
      }
      pruneDrafts(storage, { savedBefore: now - DRAFT_MAX_AGE_MS, keep: isOurs })
    },
    write,
    restore(draft, current, now) {
      const values = onto(draft, current)
      const isKept = !hasTyped(values, current, initial) && write(current, now) === "saved"
      if (isKept) own = newKey()
      sentAs = draft.sentAs
      if (write(values, now) === "saved") discard(draft)
      return { values, isKept }
    },
    discard,
    send(values, savedAt) {
      const same = !sentAs && sameSent && !draftDiffers(values, sameSent.values) ? sameSent : null
      sentAs ??= same?.sentAs ?? randomKey()
      if (write(values, savedAt) === "saved" && same) discard(same)
      if (same) sameSent = undefined
      return sentAs
    },
    startOver() {
      sentAs = undefined
    },
    clear() {
      removeDraft(getStorage(), own)
    },
  }
}
