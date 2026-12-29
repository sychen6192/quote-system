// Adapted from Invoify (https://github.com/al1abb/invoify), MIT License, Copyright (c) 2023 Ali Abbasov.
//
// Draft autosave for long forms: the latest values are parked and written to
// localStorage (lib/form-drafts.ts) on a trailing debounce, and flushed when a
// field or the page is left (pagehide / visibilitychange — not `unload`, which
// mobile Safari ignores) or the form unmounts. A failed write reports "error",
// not "saved".

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { useDebouncedCallback } from "@/hooks/use-debounced-value"
import { useMounted } from "@/hooks/use-mounted"
import { createFormDrafts, type FormDrafts, type FormDraftsOptions, type FoundDraft } from "@/lib/form-drafts"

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

export type UseFormDraftOptions<T> = Pick<FormDraftsOptions<T>, "key" | "versionsPrefix" | "handedOver" | "onto"> & {
  /** Calls back with the latest values on every change; returns an unsubscribe. Must be stable. */
  subscribe: (onChange: (values: T) => void) => () => void
  /** What the form started from: a stored draft equal to it is not offered for restore. */
  initialValues: T
  debounceMs?: number
}

export type UseFormDraftResult<T> = Pick<FormDrafts<T>, "key" | "startOver"> & {
  statusStore: DraftStatusStore
  /** The drafts found on mount (see FormDrafts.offers), until one is restored; without those that were discarded. */
  restorable: FoundDraft<T>[]
  /** The caller resets the form with these values. */
  restore(draft: FoundDraft<T>, current: T): { values: T; isKept: boolean }
  discard(draft: FoundDraft<T>): void
  /** After a successful save: stop autosaving and delete this form's draft. */
  clear(): void
  /** Write any pending change now (before a reload). */
  flush(): void
  /** See {@link FormDrafts}. */
  send(values: T): string
}

/** The options are those of the first render: give the form a `key` where they can change. */
export function useFormDraft<T>({
  subscribe,
  initialValues,
  debounceMs = 600,
  ...options
}: UseFormDraftOptions<T>): UseFormDraftResult<T> {
  const [statusStore] = useState(createDraftStatusStore)
  const [drafts] = useState(() => createFormDrafts<T>({ ...options, initial: initialValues }))
  const pendingRef = useRef<{ values: T } | null>(null)
  const stoppedRef = useRef(false)

  // Read once after hydration, before anything is tidied up; the server
  // render and the hydration pass both see none.
  const mounted = useMounted()
  const found = useMemo(() => (mounted ? drafts.offers() : []), [mounted, drafts])
  const [left, setLeft] = useState<FoundDraft<T>[] | null>(null)
  const restorable = left ?? found
  useEffect(() => {
    if (mounted) drafts.begin(Date.now())
  }, [mounted, drafts])

  const flush = useCallback(() => {
    const pending = pendingRef.current
    if (!pending || stoppedRef.current) return
    pendingRef.current = null
    const savedAt = Date.now()
    const result = drafts.write(pending.values, savedAt)
    statusStore.set(
      result === "saved" ? { status: "saved", savedAt } : result === "failed" ? { status: "error", savedAt: null } : IDLE
    )
  }, [drafts, statusStore])

  const schedule = useDebouncedCallback(flush, debounceMs)

  // In time for what useTypedEarly hands to the form.
  useLayoutEffect(() => {
    const unsubscribe = subscribe((values) => {
      if (stoppedRef.current) return
      pendingRef.current = { values }
      statusStore.set({ status: "pending", savedAt: statusStore.get().savedAt })
      schedule()
    })
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush()
    }
    window.addEventListener("pagehide", flush)
    // Whatever is clicked next may replace the form with one that looks for drafts.
    window.addEventListener("focusout", flush)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      unsubscribe()
      window.removeEventListener("pagehide", flush)
      window.removeEventListener("focusout", flush)
      document.removeEventListener("visibilitychange", onVisibility)
      schedule.cancel()
      flush()
    }
  }, [subscribe, schedule, flush, statusStore])

  const restore = useCallback(
    (draft: FoundDraft<T>, current: T) => {
      schedule.cancel()
      pendingRef.current = null
      setLeft([])
      return drafts.restore(draft, current, Date.now())
    },
    [drafts, schedule]
  )

  const discard = useCallback(
    (draft: FoundDraft<T>) => {
      setLeft(restorable.filter((other) => other !== draft))
      drafts.discard(draft)
    },
    [drafts, restorable]
  )

  const clear = useCallback(() => {
    stoppedRef.current = true
    pendingRef.current = null
    schedule.cancel()
    drafts.clear()
    statusStore.set(IDLE)
  }, [drafts, schedule, statusStore])

  const send = useCallback(
    (values: T) => {
      flush()
      return drafts.send(values, Date.now())
    },
    [drafts, flush]
  )

  return useMemo(
    () => ({ statusStore, restorable, restore, discard, clear, flush, send, key: drafts.key, startOver: drafts.startOver }),
    [statusStore, restorable, restore, discard, clear, flush, send, drafts]
  )
}

export default useFormDraft
