// Adapted from Invoify (https://github.com/al1abb/invoify), MIT License, Copyright (c) 2023 Ali Abbasov.
//
// Draft autosave for long forms: the latest values are parked and written to
// localStorage on a trailing debounce, and flushed when the page is hidden
// (pagehide / visibilitychange — not `unload`, which mobile Safari ignores)
// or the form unmounts. A draft is a convenience, never a guarantee: every
// storage call is wrapped, and a failed write reports "error", not "saved".

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { useDebouncedCallback } from "@/hooks/use-debounced-value"
import { useMounted } from "@/hooks/use-mounted"
import { toNumberOrNaN } from "@/lib/decimal-input"

export const DRAFT_VERSION = 1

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

/** Every key starting with `prefix` except `other`. */
function keysWith(storage: DraftStorage | null, prefix: string, other: string): string[] {
  const keys: string[] = []
  try {
    for (let i = 0; i < (storage?.length ?? 0); i++) {
      const key = storage?.key?.(i)
      if (key?.startsWith(prefix) && key !== other) keys.push(key)
    }
  } catch {
    // Enumeration can throw when storage is blocked mid-session.
  }
  return keys
}

/**
 * Removes every key starting with `prefix` except `keep` (stale edit drafts).
 * With `savedBefore`, only drafts saved before that time (and unreadable
 * ones) go: newer drafts of other sources are kept.
 */
export function pruneDrafts(
  storage: DraftStorage | null,
  prefix: string,
  keep: string,
  { savedBefore = Infinity }: { savedBefore?: number } = {}
): void {
  for (const key of keysWith(storage, prefix, keep)) {
    if ((readDraft(storage, key)?.savedAt ?? -Infinity) < savedBefore) removeDraft(storage, key)
  }
}

/** The newer of two drafts, the first one when they are of the same time. */
const newer = <T>(a: StoredDraft<T> | null, b: StoredDraft<T> | null): StoredDraft<T> | null =>
  a && b ? (b.savedAt > a.savedAt ? b : a) : (a ?? b)

/**
 * What a form offers to restore on mount: the draft stored under its key, or
 * what was typed into an older version of the record, whichever is newer. That
 * is a draft with `olderPrefix`, or a seed handed over in memory (edits
 * carried across "Reload latest").
 */
export function draftToOffer<T>(
  storage: DraftStorage | null,
  key: string,
  { olderPrefix, seed = null }: { olderPrefix?: string; seed?: StoredDraft<T> | null } = {}
): StoredDraft<T> | null {
  const stored = readDraft<T>(storage, key)
  const others = olderPrefix ? keysWith(storage, olderPrefix, key).map((other) => readDraft<T>(storage, other)) : []
  const older = others.reduce(newer, seed)
  const offer = newer(stored, older)
  return offer && offer !== stored ? { ...offer, outdated: true } : offer
}

/** 32 hex digits. crypto.randomUUID is not there on a plain http address. */
function randomKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export type DraftWriter<T> = {
  /** writeDraft under this form's key; a successful write makes the draft this form's. */
  write(values: T, savedAt: number): boolean
  /**
   * The stored draft was restored into this form: it is this form's now. With
   * `untilChanged`, the form only started with the same values: what it was
   * sent as goes for those, and once they are changed it is another record.
   */
  adopt(draft: StoredDraft<T>, options?: { untilChanged?: boolean }): void
  /**
   * The key to send `values` with. It stays the same, also across a reload,
   * until the record is saved: the server may have done so without the answer
   * getting here.
   */
  send(values: T, savedAt: number): string
  /** What is sent from here on is another record. */
  startOver(): void
  /**
   * Removes the stored draft only if it is this form's. A draft that was
   * merely offered (a different, half-finished quote) survives a save.
   */
  clear(): void
}

/** `base`: what the form starts from, to be kept with what is typed into it. */
export function createDraftWriter<T>(
  key: string,
  getStorage: () => DraftStorage | null = getDraftStorage,
  base?: T
): DraftWriter<T> {
  let owns = false
  let sentAs: string | undefined
  // The values that `sentAs` goes for, when it does not go for whatever this form has.
  let sentValues: T | undefined
  const keyOf = (values: T) => (sentValues === undefined || !draftDiffers(values, sentValues) ? sentAs : undefined)
  const write = (values: T, savedAt: number) => {
    const ok = writeDraft(getStorage(), key, values, savedAt, { sentAs: keyOf(values), base })
    if (ok) owns = true
    return ok
  }
  return {
    write,
    adopt(draft, { untilChanged = false } = {}) {
      owns = true
      sentAs = draft.sentAs
      sentValues = untilChanged ? draft.values : undefined
    },
    send(values, savedAt) {
      sentAs = keyOf(values) ?? randomKey()
      sentValues = undefined
      // A draft that was merely offered stays.
      if (owns || !readDraft(getStorage(), key)) write(values, savedAt)
      return sentAs
    },
    startOver() {
      sentAs = undefined
    },
    clear() {
      if (owns) removeDraft(getStorage(), key)
    },
  }
}

const plain = (value: unknown) => {
  if (typeof value === "string") return value.trim()
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : ""
  return value ?? ""
}

const SENT_AS = "sentAs"

/**
 * The browser keeps this with the page when it is loaded again, and not when
 * the same page is opened anew.
 */
function rememberSentHere(sentAs: string): void {
  try {
    window.history.replaceState({ ...window.history.state, [SENT_AS]: sentAs }, "")
  } catch {
    // Then the page counts as opened anew.
  }
}

const wasSentHere = (sentAs: string): boolean => window.history.state?.[SENT_AS] === sentAs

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

export type DraftStatus = "idle" | "pending" | "saved" | "error"
export type DraftStatusSnapshot = { status: DraftStatus; savedAt: number | null }

export type DraftStatusStore = {
  get(): DraftStatusSnapshot
  set(next: DraftStatusSnapshot): void
  subscribe(listener: () => void): () => void
}

const IDLE: DraftStatusSnapshot = { status: "idle", savedAt: null }

/**
 * Autosave status lives outside React state so only the indicator
 * re-renders when it changes, not the whole form.
 */
export function createDraftStatusStore(): DraftStatusStore {
  let snapshot = IDLE
  const listeners = new Set<() => void>()
  return {
    get: () => snapshot,
    set(next) {
      if (next.status === snapshot.status && next.savedAt === snapshot.savedAt) return
      snapshot = next
      listeners.forEach((listener) => listener())
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export function useDraftStatus(store: DraftStatusStore): DraftStatusSnapshot {
  return useSyncExternalStore(store.subscribe, store.get, () => IDLE)
}

export type UseFormDraftOptions<T> = {
  /** localStorage key, e.g. qs:draft:new */
  key: string
  /** Calls back with the latest values on every change; returns an unsubscribe. Must be stable. */
  subscribe: (onChange: (values: T) => void) => () => void
  /** What the form started from: a stored draft equal to it is not offered for restore. */
  initialValues: T
  debounceMs?: number
  /**
   * Drafts with this prefix other than `key` are of older versions of the same
   * record: the newest is offered as this one's, and none of them is kept.
   */
  prunePrefix?: string
  /** They are other records' drafts instead: only those older than this are deleted. */
  pruneMaxAgeMs?: number
  /** Typed into an older version as well, and handed over in memory. Must be stable. */
  seed?: StoredDraft<T> | null
  /** What to restore of a draft that was typed into an older version. Must be stable. */
  ontoLatest?: (draft: StoredDraft<T>, latest: T) => T
}

export type UseFormDraftResult<T> = {
  statusStore: DraftStatusStore
  /** A draft found on mount that differs from the initial values, until restored or discarded. */
  restorable: StoredDraft<T> | null
  /** Returns the values to go on with (the caller resets the form with them). */
  restore(): T | null
  discard(): void
  /**
   * After a successful save: stop autosaving and drop the draft, if it is
   * this form's (written or restored here; an unrelated draft that was only
   * offered stays).
   */
  clear(): void
  /** Write any pending change now (before a reload). */
  flush(): void
  /** See {@link DraftWriter}. */
  send(values: T): string
  startOver(): void
}

export function useFormDraft<T>({
  key,
  subscribe,
  initialValues,
  debounceMs = 600,
  prunePrefix,
  pruneMaxAgeMs,
  seed = null,
  ontoLatest,
}: UseFormDraftOptions<T>): UseFormDraftResult<T> {
  const [statusStore] = useState(createDraftStatusStore)
  const pendingRef = useRef<{ values: T } | null>(null)
  const stoppedRef = useRef(false)
  const [initial] = useState(() => initialValues)
  const olderPrefix = pruneMaxAgeMs === undefined ? prunePrefix : undefined
  const writer = useMemo(
    () => createDraftWriter<T>(key, getDraftStorage, olderPrefix ? initial : undefined),
    [key, olderPrefix, initial]
  )
  const [decided, setDecided] = useState(false)

  // Read once after hydration, before any autosave can overwrite it; the
  // server render and the hydration pass both see "no draft".
  const mounted = useMounted()
  const found = useMemo(
    () => (mounted ? draftToOffer<T>(getDraftStorage(), key, { olderPrefix, seed }) : null),
    [mounted, key, olderPrefix, seed]
  )
  const toRestore = useMemo(
    () => (found?.outdated && ontoLatest ? ontoLatest(found, initial) : (found?.values ?? null)),
    [found, initial, ontoLatest]
  )
  const differs = useMemo(() => toRestore !== null && draftDiffers(toRestore, initial), [toRestore, initial])
  const restorable = !decided && differs ? found : null

  const flush = useCallback(() => {
    const pending = pendingRef.current
    if (!pending || stoppedRef.current) return
    pendingRef.current = null
    const savedAt = Date.now()
    const ok = writer.write(pending.values, savedAt)
    statusStore.set(ok ? { status: "saved", savedAt } : { status: "error", savedAt: null })
  }, [writer, statusStore])

  const schedule = useDebouncedCallback(flush, debounceMs)

  // Sent just as the form starts. If the page was loaded again, that is this
  // record; if the same was started anew (a second copy of a quote), it is not
  // once something is changed.
  useEffect(() => {
    if (found?.sentAs && !differs) writer.adopt(found, { untilChanged: !wasSentHere(found.sentAs) })
  }, [found, differs, writer])

  // What was typed into an older version becomes this one's before that one's
  // is deleted, and so survives a reload.
  useEffect(() => {
    if (!mounted) return
    const storage = getDraftStorage()
    if (restorable?.outdated && (readDraft(storage, key)?.savedAt ?? -Infinity) < restorable.savedAt) {
      if (!writeDraft(storage, key, restorable.values, restorable.savedAt, restorable)) return
    }
    if (!prunePrefix) return
    const savedBefore = pruneMaxAgeMs === undefined ? undefined : Date.now() - pruneMaxAgeMs
    pruneDrafts(storage, prunePrefix, key, { savedBefore })
  }, [mounted, restorable, prunePrefix, pruneMaxAgeMs, key])

  useEffect(() => {
    const unsubscribe = subscribe((values) => {
      if (stoppedRef.current) return
      // Typed before the scripts were there, or filled in again by the browser:
      // it does that to a few fields only, and the draft has all of them.
      if (!mounted && draftToOffer(getDraftStorage(), key, { olderPrefix, seed })) return
      pendingRef.current = { values }
      statusStore.set({ status: "pending", savedAt: statusStore.get().savedAt })
      schedule()
    })
    const onPageHide = () => flush()
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush()
    }
    window.addEventListener("pagehide", onPageHide)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      unsubscribe()
      window.removeEventListener("pagehide", onPageHide)
      document.removeEventListener("visibilitychange", onVisibility)
      schedule.cancel()
      flush()
    }
  }, [subscribe, schedule, flush, statusStore, mounted, key, olderPrefix, seed])

  const restore = useCallback((): T | null => {
    setDecided(true)
    if (found) writer.adopt(found)
    return toRestore
  }, [found, toRestore, writer])

  const discard = useCallback(() => {
    setDecided(true)
    const storage = getDraftStorage()
    // Only the draft that was offered: edits made since then are newer.
    if (found && readDraft(storage, key)?.savedAt === found.savedAt) removeDraft(storage, key)
  }, [found, key])

  const clear = useCallback(() => {
    stoppedRef.current = true
    pendingRef.current = null
    schedule.cancel()
    writer.clear()
    statusStore.set(IDLE)
  }, [writer, schedule, statusStore])

  const send = useCallback(
    (values: T) => {
      flush()
      const sentAs = writer.send(values, Date.now())
      rememberSentHere(sentAs)
      return sentAs
    },
    [flush, writer]
  )

  return useMemo(
    () => ({ statusStore, restorable, restore, discard, clear, flush, send, startOver: writer.startOver }),
    [statusStore, restorable, restore, discard, clear, flush, send, writer]
  )
}

export default useFormDraft
