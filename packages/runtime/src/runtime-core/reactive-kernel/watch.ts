import type { ReactiveRuntimeServices as ReactiveEffectRuntime } from './runtime-services.js'
/**
 * Watchers compose source normalization and an untracked handler over the
 * shared signal/effect runtime; they do not introduce a second graph. Single,
 * multi-source, deep, and path reads preserve their own equality rules and
 * ordering. The initial collection is synchronous, while later runs may use a
 * custom scheduler or debounce. Handler cleanup remains associated with the
 * watcher even though handler reads are not collected as dependencies.
 */

import { type EffectScheduler, EffectHandle } from './effect.js'
import {
  graphMarkNodeClean,
  graphMarkNodeDirty,
  graphPendingComputedEffects,
} from './graph-core.js'
import { type EqualityComparator, SignalHandle, type SignalPath } from './signal.js'

export interface WatchEffectOptions {
  readonly debounce?: number
  readonly scheduler?: EffectScheduler
}

export interface WatchOptions<T = unknown> extends WatchEffectOptions {
  readonly equals?: EqualityComparator<T>
  readonly immediate?: boolean
}

export type WatchHandler<T> = (next: T, previous: T | undefined) => void
export type WatchSource<T = unknown> = SignalHandle<T> | (() => T)
export type WatchSourceValue<T> = T extends WatchSource<infer TValue> ? TValue : T
export type WatchMultiValues<TSources extends readonly unknown[]> = {
  -readonly [K in keyof TSources]: WatchSourceValue<TSources[K]>
}

interface SignalLike<T = unknown> {
  get(): T
}

const isSignalLike = (value: unknown): value is SignalLike => {
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function') return false
  try {
    return typeof Reflect.get(value, 'get') === 'function'
  } catch {
    return false
  }
}

const readSignalLike = (source: SignalLike): unknown => {
  try {
    const getter = Reflect.get(source, 'get')
    return typeof getter === 'function' ? Reflect.apply(getter, source, []) : undefined
  } catch {
    return undefined
  }
}

const createWatcherEffect = (
  runtime: ReactiveEffectRuntime,
  callback: (id: number) => void,
  options: WatchEffectOptions,
): EffectHandle => {
  if (options.scheduler !== undefined || typeof options.debounce !== 'number') {
    let handle: EffectHandle
    handle = runtime.createEffect(() => callback(handle.id), {
      lazy: true,
      scheduler: options.scheduler,
      watcher: true,
    })
    // The first run is synchronous even with a custom scheduler so dependencies
    // exist before createWatcher returns.
    runtime.runEffect(handle.id)
    return handle
  }

  const delay = options.debounce
  let timer: ReturnType<typeof setTimeout> | undefined
  let handle: EffectHandle | undefined
  const clearPendingTimer = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }
  const rearmForNextInvalidation = (): void => {
    if (handle === undefined) return
    const record = runtime.storage?.effects.get(handle.id)
    if (record === undefined) return
    const node = record[3]
    for (const [computedNode] of graphPendingComputedEffects(runtime.storage.graph, node)) {
      graphMarkNodeDirty(runtime.storage.graph, computedNode)
    }
    graphMarkNodeClean(runtime.storage.graph, node)
  }
  const scheduler: EffectScheduler = runner => {
    clearPendingTimer()
    rearmForNextInvalidation()
    timer = setTimeout(() => {
      timer = undefined
      runner()
    }, delay)
  }

  handle = runtime.createEffect(
    () => {
      runtime.onCleanup(clearPendingTimer)
      callback(handle!.id)
    },
    {
      lazy: true,
      scheduler,
      watcher: true,
    },
  )
  runtime.runEffect(handle.id)
  return handle
}

const shallowArrayEqual: EqualityComparator<readonly unknown[]> = (previous, next) =>
  previous.length === next.length && previous.every((value, index) => Object.is(value, next[index]))

const isPlainObject = (value: object): boolean => {
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const cloneDeepSnapshot = <T>(value: T, seen = new WeakMap<object, unknown>()): T => {
  if (typeof value !== 'object' || value === null) return value
  const cached = seen.get(value)
  if (cached !== undefined) return cached as T

  if (Array.isArray(value)) {
    const cloned: unknown[] = []
    cloned.length = value.length
    seen.set(value, cloned)
    for (let index = 0; index < value.length; index++) {
      if (index in value) cloned[index] = cloneDeepSnapshot(value[index], seen)
    }
    return cloned as T
  }

  if (value instanceof Date) return new Date(value.getTime()) as T
  if (value instanceof RegExp) return new RegExp(value.source, value.flags) as T

  if (value instanceof Map) {
    const cloned = new Map<unknown, unknown>()
    seen.set(value, cloned)
    for (const [key, entry] of value.entries()) {
      cloned.set(cloneDeepSnapshot(key, seen), cloneDeepSnapshot(entry, seen))
    }
    return cloned as T
  }

  if (value instanceof Set) {
    const cloned = new Set<unknown>()
    seen.set(value, cloned)
    for (const entry of value.values()) {
      cloned.add(cloneDeepSnapshot(entry, seen))
    }
    return cloned as T
  }

  if (isPlainObject(value)) {
    const proto = Object.getPrototypeOf(value)
    const cloned: Record<string, unknown> = proto === null ? Object.create(null) : {}
    seen.set(value, cloned)
    for (const key of Object.keys(value)) {
      cloned[key] = cloneDeepSnapshot((value as Record<string, unknown>)[key], seen)
    }
    return cloned as T
  }

  return value
}

const deepEqual = (
  previous: unknown,
  next: unknown,
  seen = new WeakMap<object, object>(),
): boolean => {
  if (Object.is(previous, next)) return true
  if (typeof previous !== typeof next || previous === null || next === null) return false
  if (typeof previous !== 'object' || typeof next !== 'object') return false
  const previousSeen = seen.get(previous)
  if (previousSeen === next) return true
  seen.set(previous, next)

  try {
    const previousArray = Array.isArray(previous)
    if (previousArray !== Array.isArray(next)) return false
    if (previousArray) {
      const nextArray = next as unknown[]
      if (previous.length !== nextArray.length) return false
      for (let index = 0; index < previous.length; index++) {
        if (index in previous !== index in nextArray) return false
        if (!deepEqual(previous[index], nextArray[index], seen)) return false
      }
      return true
    }

    if (previous instanceof Date || next instanceof Date) {
      return (
        previous instanceof Date &&
        next instanceof Date &&
        Object.is(previous.getTime(), next.getTime())
      )
    }

    if (previous instanceof RegExp || next instanceof RegExp) {
      return (
        previous instanceof RegExp &&
        next instanceof RegExp &&
        previous.source === next.source &&
        previous.flags === next.flags
      )
    }

    if (previous instanceof Map || next instanceof Map) {
      if (!(previous instanceof Map && next instanceof Map) || previous.size !== next.size) {
        return false
      }
      const unmatchedPrev: Array<[unknown, unknown]> = []
      const unmatchedNext: Array<[unknown, unknown]> = []
      for (const [key, prevValue] of previous.entries()) {
        if (next.has(key)) {
          if (!deepEqual(prevValue, next.get(key), seen)) return false
        } else {
          unmatchedPrev.push([key, prevValue])
        }
      }
      if (unmatchedPrev.length === 0) return true
      for (const [key, nextValue] of next.entries()) {
        if (!previous.has(key)) unmatchedNext.push([key, nextValue])
      }
      if (unmatchedPrev.length !== unmatchedNext.length) return false
      for (const [prevKey, prevValue] of unmatchedPrev) {
        const matchIndex = unmatchedNext.findIndex(
          ([nextKey, nextValue]) =>
            deepEqual(prevKey, nextKey, seen) && deepEqual(prevValue, nextValue, seen),
        )
        if (matchIndex === -1) return false
        unmatchedNext.splice(matchIndex, 1)
      }
      return true
    }

    if (previous instanceof Set || next instanceof Set) {
      if (!(previous instanceof Set && next instanceof Set) || previous.size !== next.size) {
        return false
      }
      const unmatchedPrev: unknown[] = []
      const unmatchedNext: unknown[] = []
      for (const prevValue of previous.values()) {
        if (!next.has(prevValue)) unmatchedPrev.push(prevValue)
      }
      if (unmatchedPrev.length === 0) return true
      for (const nextValue of next.values()) {
        if (!previous.has(nextValue)) unmatchedNext.push(nextValue)
      }
      if (unmatchedPrev.length !== unmatchedNext.length) return false
      for (const prevValue of unmatchedPrev) {
        const matchIndex = unmatchedNext.findIndex(nextValue =>
          deepEqual(prevValue, nextValue, seen),
        )
        if (matchIndex === -1) return false
        unmatchedNext.splice(matchIndex, 1)
      }
      return true
    }

    if (!isPlainObject(previous) || !isPlainObject(next)) return false

    const previousKeys = Object.keys(previous)
    const nextRecord = next as Record<string, unknown>
    if (previousKeys.length !== Object.keys(nextRecord).length) return false
    return previousKeys.every(
      key =>
        Object.prototype.hasOwnProperty.call(nextRecord, key) &&
        deepEqual((previous as Record<string, unknown>)[key], nextRecord[key], seen),
    )
  } finally {
    if (previousSeen === undefined) seen.delete(previous)
    else seen.set(previous, previousSeen)
  }
}

const identitySnapshot = <T>(value: T): T => value

const createWatcher = <T>(
  runtime: ReactiveEffectRuntime,
  getter: () => T,
  handler: WatchHandler<T>,
  options: WatchOptions<T>,
  fallbackEquals: EqualityComparator<T> = Object.is,
  snapshot: (value: T) => T = identitySnapshot,
): EffectHandle => {
  let first = true
  let previous: T | undefined
  const equals = options.equals ?? fallbackEquals
  const callback = (id: number): void => {
    const next = getter()
    const changed = first || !equals(previous as T, next)
    if (first) {
      first = false
      previous = snapshot(next)
      if (options.immediate) {
        runtime.runWatcherHandler(id, () => handler(next, undefined))
      }
    } else if (changed) {
      const oldValue = previous
      previous = snapshot(next)
      runtime.runWatcherHandler(id, () => handler(next, oldValue))
    } else if (options.equals !== undefined) {
      previous = snapshot(next)
    }
  }

  return createWatcherEffect(runtime, callback, options)
}

export const watchFn = <T>(
  runtime: ReactiveEffectRuntime,
  getter: () => T,
  handler: WatchHandler<T>,
  options?: WatchOptions<T> | null,
): EffectHandle => createWatcher(runtime, getter, handler, options ?? {})

export const watchEffect = (
  runtime: ReactiveEffectRuntime,
  callback: () => void,
  options?: WatchEffectOptions | null,
): EffectHandle => createWatcherEffect(runtime, () => callback(), options ?? {})

export const watchSignal = <T>(
  runtime: ReactiveEffectRuntime,
  source: Pick<SignalHandle<T>, 'get'>,
  handler: WatchHandler<T>,
  options?: WatchOptions<T> | null,
): EffectHandle => createWatcher(runtime, () => source.get(), handler, options ?? {})

export const watchDeepSignal = <T>(
  runtime: ReactiveEffectRuntime,
  source: Pick<SignalHandle<T>, 'get'>,
  handler: WatchHandler<T>,
  options?: WatchOptions<T> | null,
): EffectHandle =>
  createWatcher(runtime, () => source.get(), handler, options ?? {}, deepEqual, cloneDeepSnapshot)

export const watchPath = <T>(
  runtime: ReactiveEffectRuntime,
  source: Pick<SignalHandle<T>, 'getPath'>,
  path: SignalPath,
  handler: WatchHandler<unknown>,
  options?: WatchOptions<unknown> | null,
): EffectHandle => createWatcher(runtime, () => source.getPath(path), handler, options ?? {})

const resolveSource = (source: unknown): unknown => {
  if (typeof source === 'function') {
    try {
      return Reflect.apply(source, undefined, [])
    } catch {
      return undefined
    }
  }
  if (isSignalLike(source)) return readSignalLike(source)
  return source
}

export function watch<TSources extends readonly unknown[]>(
  runtime: ReactiveEffectRuntime,
  source: readonly [...TSources],
  handler: WatchHandler<WatchMultiValues<TSources>>,
  options?: WatchOptions<WatchMultiValues<TSources>> | null,
): EffectHandle
export function watch<T>(
  runtime: ReactiveEffectRuntime,
  source: WatchSource<T>,
  handler: WatchHandler<T>,
  options?: WatchOptions<T> | null,
): EffectHandle
export function watch<T>(
  runtime: ReactiveEffectRuntime,
  source: T,
  handler: WatchHandler<T>,
  options?: WatchOptions<T> | null,
): EffectHandle
export function watch(
  runtime: ReactiveEffectRuntime,
  source: unknown,
  handler: (...args: never[]) => unknown,
  options?:
    | (WatchEffectOptions & {
        readonly equals?: (...args: never[]) => boolean
        readonly immediate?: boolean
      })
    | null,
): EffectHandle {
  const resolvedHandler = handler as unknown as WatchHandler<unknown>
  const resolvedOptions = options as unknown as WatchOptions<unknown> | null | undefined
  if (Array.isArray(source)) {
    const getter = (): unknown[] => source.map(resolveSource)
    return createWatcher(
      runtime,
      getter,
      resolvedHandler as WatchHandler<unknown[]>,
      (resolvedOptions ?? {}) as WatchOptions<unknown[]>,
      shallowArrayEqual,
    )
  }
  if (isSignalLike(source)) {
    return createWatcher(
      runtime,
      () => readSignalLike(source),
      resolvedHandler,
      resolvedOptions ?? {},
    )
  }
  if (typeof source === 'function') {
    return createWatcher(
      runtime,
      () => Reflect.apply(source, undefined, []) as unknown,
      resolvedHandler,
      resolvedOptions ?? {},
    )
  }
  return createWatcher(runtime, () => resolveSource(source), resolvedHandler, resolvedOptions ?? {})
}
