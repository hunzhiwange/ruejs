interface DirectSelectorSubscriber {
  callback: () => unknown
  untrack: <R>(callback: () => R) => R
  detach: Set<() => void>
  active: boolean
  running: boolean
}
let currentDirectSelectorSubscriber: DirectSelectorSubscriber | undefined
export const _$selectorCleanupRegistry = Symbol('rue.selectorCleanupRegistry')
export interface SelectorCleanupRegistry {
  clear(): void
  disposeHandles?(handles: Iterable<SelectorKeyCleanup>): void
}
export type SelectorKeyCleanup = (() => void) & {
  [_$selectorCleanupRegistry]?: SelectorCleanupRegistry
}
const runDirectSelectorSubscriber = (subscriber: DirectSelectorSubscriber): void => {
  if (!subscriber.active || subscriber.running) return
  subscriber.running = true
  for (const detach of subscriber.detach) detach()
  subscriber.detach.clear()
  const previous = currentDirectSelectorSubscriber
  currentDirectSelectorSubscriber = subscriber
  try {
    subscriber.untrack(subscriber.callback)
  } finally {
    currentDirectSelectorSubscriber = previous
    subscriber.running = false
  }
}

/** Key-filtered callbacks share selector invalidation without allocating per-row effects. */
export const createSelectorSubscriptions = <T>(untrack: <R>(callback: () => R) => R) => {
  const subscribers = new Map<T, Map<DirectSelectorSubscriber, () => void>>()
  const keyedSubscribers = new Map<T, Set<() => unknown>>()
  const uniqueKeyedSubscribers = new Map<T, (() => unknown) | Set<() => unknown>>()
  const uniqueCleanupRegistry: SelectorCleanupRegistry = {
    clear: () => uniqueKeyedSubscribers.clear(),
    disposeHandles: handles => {
      for (const cleanup of handles) {
        if (cleanup[_$selectorCleanupRegistry] === uniqueCleanupRegistry) {
          cleanup()
        }
      }
    },
  }
  let readingKeyedSubscription = false
  const runKeyedSubscriber = (callback: () => unknown): void => {
    const previous = readingKeyedSubscription
    readingKeyedSubscription = true
    try {
      untrack(callback)
    } finally {
      readingKeyedSubscription = previous
    }
  }
  const runUniqueSubscribers = (entry: (() => unknown) | Set<() => unknown> | undefined): void => {
    if (entry === undefined) return
    if (typeof entry === 'function') {
      runKeyedSubscriber(entry)
      return
    }
    for (const callback of Array.from(entry)) runKeyedSubscriber(callback)
  }
  return {
    track(key: T): boolean {
      if (readingKeyedSubscription) return true
      const subscriber = currentDirectSelectorSubscriber
      if (subscriber === undefined) return false
      let entries = subscribers.get(key)
      if (entries === undefined) subscribers.set(key, (entries = new Map()))
      if (!entries.has(subscriber)) {
        const detach = () => {
          entries.delete(subscriber)
          subscriber.detach.delete(detach)
          if (entries.size === 0) subscribers.delete(key)
        }
        entries.set(subscriber, detach)
        subscriber.detach.add(detach)
      }
      return true
    },
    notify(previous: T, next: T): void {
      const pending = new Set([
        ...(subscribers.get(previous)?.keys() ?? []),
        ...(subscribers.get(next)?.keys() ?? []),
      ])
      for (const subscriber of pending) runDirectSelectorSubscriber(subscriber)
      const keyedPending = new Set([
        ...(keyedSubscribers.get(previous) ?? []),
        ...(keyedSubscribers.get(next) ?? []),
      ])
      for (const callback of keyedPending) runKeyedSubscriber(callback)
      const previousUnique = uniqueKeyedSubscribers.get(previous)
      const nextUnique = Object.is(previous, next) ? undefined : uniqueKeyedSubscribers.get(next)
      runUniqueSubscribers(previousUnique)
      if (nextUnique !== previousUnique) runUniqueSubscribers(nextUnique)
    },
    dispose(): void {
      for (const entries of subscribers.values()) {
        for (const detach of entries.values()) detach()
      }
      subscribers.clear()
      keyedSubscribers.clear()
      uniqueKeyedSubscribers.clear()
    },
    subscribe(callback: () => unknown): () => void {
      const subscriber: DirectSelectorSubscriber = {
        callback,
        untrack,
        detach: new Set(),
        active: true,
        running: false,
      }
      const dispose = () => {
        subscriber.active = false
        for (const detach of subscriber.detach) detach()
        subscriber.detach.clear()
      }
      try {
        runDirectSelectorSubscriber(subscriber)
      } catch (error) {
        dispose()
        throw error
      }
      return dispose
    },
    subscribeKey(key: T, callback: () => unknown): () => void {
      let entries = keyedSubscribers.get(key)
      if (entries === undefined) keyedSubscribers.set(key, (entries = new Set()))
      entries.add(callback)
      const dispose = () => {
        entries.delete(callback)
        if (entries.size === 0) keyedSubscribers.delete(key)
      }
      try {
        runKeyedSubscriber(callback)
      } catch (error) {
        dispose()
        throw error
      }
      return dispose
    },
    subscribeKeyUnique(key: T, callback: () => unknown): () => void {
      const existing = uniqueKeyedSubscribers.get(key)
      if (existing === undefined) {
        uniqueKeyedSubscribers.set(key, callback)
      } else if (typeof existing === 'function') {
        if (existing !== callback) {
          uniqueKeyedSubscribers.set(key, new Set([existing, callback]))
        }
      } else {
        existing.add(callback)
      }
      let active = true
      const dispose: SelectorKeyCleanup = () => {
        if (!active) return
        active = false
        const current = uniqueKeyedSubscribers.get(key)
        if (current === callback) {
          uniqueKeyedSubscribers.delete(key)
        } else if (current instanceof Set) {
          current.delete(callback)
          if (current.size === 0) {
            uniqueKeyedSubscribers.delete(key)
          } else if (current.size === 1) {
            uniqueKeyedSubscribers.set(key, current.values().next().value!)
          }
        }
      }
      dispose[_$selectorCleanupRegistry] = uniqueCleanupRegistry
      try {
        runKeyedSubscriber(callback)
      } catch (error) {
        dispose()
        throw error
      }
      return dispose
    },
  }
}
