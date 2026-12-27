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

const notifySubscriber = <S>(run: (subscriber: S) => void, subscriber: S, errors: unknown[]) => {
  try {
    run(subscriber)
  } catch (error) {
    errors.push(error)
  }
}

/** Key-filtered callbacks share selector invalidation without allocating per-row effects. */
export const createSelectorSubscriptions = <T>(untrack: <R>(callback: () => R) => R) => {
  const subscribers = new Map<T, Map<DirectSelectorSubscriber, () => void>>()
  type Binding = { key: T; callback: () => unknown }
  type Bindings = Map<T, Binding | Set<Binding>>
  const keyedSubscribers: Bindings = new Map()
  const uniqueKeyedSubscribers: Bindings = new Map()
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
  const subscribeKeyed = (
    bindings: Bindings,
    key: T,
    callback: () => unknown,
  ): SelectorKeyCleanup => {
    const binding = { key, callback }
    const existing = bindings.get(key)
    if (existing === undefined) bindings.set(key, binding)
    else if (existing instanceof Set) existing.add(binding)
    else bindings.set(key, new Set([existing, binding]))

    const dispose: SelectorKeyCleanup = () => {
      const current = bindings.get(key)
      if (current === binding) bindings.delete(key)
      else if (current instanceof Set && current.delete(binding) && current.size === 1) {
        bindings.set(key, current.values().next().value!)
      }
    }
    if (bindings === uniqueKeyedSubscribers)
      dispose[_$selectorCleanupRegistry] = uniqueCleanupRegistry
    try {
      runKeyedSubscriber(callback)
    } catch (error) {
      dispose()
      throw error
    }
    return dispose
  }

  // Snapshot registrations before any callbacks run, including direct subscribers.
  const snapshot = (bindings: Bindings, key: T) => {
    const entry = bindings.get(key)
    return entry instanceof Set ? Array.from(entry) : entry
  }
  const isCurrent = (bindings: Bindings, binding: Binding) => {
    const current = bindings.get(binding.key)
    return current === binding || (current instanceof Set && current.has(binding))
  }
  const runPending = (
    bindings: Bindings,
    first: Binding | Binding[] | undefined,
    second: Binding | Binding[] | undefined,
    errors: unknown[],
  ) => {
    if (!Array.isArray(first) && !Array.isArray(second)) {
      const ranFirst = first && isCurrent(bindings, first)
      if (ranFirst) notifySubscriber(runKeyedSubscriber, first.callback, errors)
      if (
        second &&
        (!ranFirst || first.callback !== second.callback) &&
        isCurrent(bindings, second)
      ) {
        notifySubscriber(runKeyedSubscriber, second.callback, errors)
      }
      return
    }
    const seen = new Set<() => unknown>()
    for (const group of [first, second]) {
      if (!group) continue
      for (const binding of Array.isArray(group) ? group : [group]) {
        if (seen.has(binding.callback) || !isCurrent(bindings, binding)) continue
        seen.add(binding.callback)
        notifySubscriber(runKeyedSubscriber, binding.callback, errors)
      }
    }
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
      const previousKeyed = snapshot(keyedSubscribers, previous)
      const nextKeyed = snapshot(keyedSubscribers, next)
      const previousUnique = snapshot(uniqueKeyedSubscribers, previous)
      const nextUnique = snapshot(uniqueKeyedSubscribers, next)
      const errors: unknown[] = []
      for (const subscriber of pending) {
        notifySubscriber(runDirectSelectorSubscriber, subscriber, errors)
      }
      runPending(keyedSubscribers, previousKeyed, nextKeyed, errors)
      runPending(uniqueKeyedSubscribers, previousUnique, nextUnique, errors)
      if (errors.length === 1) throw errors[0]
      if (errors.length > 1) throw new AggregateError(errors, 'selector notification')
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
      return subscribeKeyed(keyedSubscribers, key, callback)
    },
    subscribeKeyUnique(key: T, callback: () => unknown): () => void {
      return subscribeKeyed(uniqueKeyedSubscribers, key, callback)
    },
  }
}
