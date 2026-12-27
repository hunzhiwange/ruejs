import type {
  WatchEffectOptions,
  WatchCallback,
  WatchOptions,
} from '../runtime-core/js-reactive/types'
import {
  _$compiledSetup,
  _$compiledStateSignal,
  effect,
  getCurrentOwner,
  registerOwnerLifecycle,
  untrack,
  onOwnerCleanup,
  signal,
  type CompiledSignalHandle,
  type EffectHandle,
  type SignalOptions,
} from '../runtime-core/compiled'
import {
  createComputed,
  type ComputedGetter,
  type ComputedHandle,
  type ComputedInput,
  type ComputedOptions,
  type ComputedSetter,
} from '../runtime-core/reactive-kernel/computed'
import {
  graphMarkNodeClean,
  graphMarkNodeDirty,
  graphPendingComputedEffects,
} from '../runtime-core/reactive-kernel/graph-core'
import {
  getSharedReactiveRuntime,
  getSharedReactiveStorage,
} from '../runtime-core/reactive-kernel/shared-runtime'

export type CompactRef<T> = CompiledSignalHandle<T> & { readonly __rue_ref__: true }
export type ReadonlyCompactRef<T> = Omit<CompactRef<T>, 'value' | 'set' | 'update'> & {
  readonly value: T
  readonly __isReadonly__: true
}
export type CompactComputed<T> = ComputedHandle<T> & { readonly __rue_ref__: true }
type ComputedPathWrite = 'setPath' | 'updatePath' | 'mutatePath' | 'mutateObservedPath'
type RejectedPathWrites<T> = {
  [K in ComputedPathWrite]: (...args: Parameters<ComputedHandle<T>[K]>) => never
}
export type ReadonlyCompactComputed<T> = Omit<
  ComputedHandle<T>,
  'value' | 'set' | 'update' | '__isReadonly__' | '__rue_ref__' | ComputedPathWrite
> &
  RejectedPathWrites<T> & {
    readonly value: T
    readonly __isReadonly__: true
    readonly __rue_ref__: true
  }

export interface WritableComputedOptions<T> {
  readonly get: ComputedGetter<T>
  readonly set: ComputedSetter<T>
}

export interface ReadonlyComputedOptions<T> {
  readonly get: ComputedGetter<T>
  readonly set?: undefined
}

const definePrimitiveCoercion = <T>(target: object, read: () => T): void => {
  Object.defineProperty(target, Symbol.toPrimitive, {
    configurable: true,
    value: (hint: string) => {
      const current = read()
      if (current == null || (typeof current !== 'object' && typeof current !== 'function')) {
        return current
      }
      if (hint === 'number') return Number(current)
      try {
        return JSON.stringify(current) ?? String(current)
      } catch {
        return String(current)
      }
    },
  })
}

export type CustomRefFactory<T> = (
  track: () => void,
  trigger: () => void,
) => { get: () => T; set: (value: T) => void }

type SetStateAction<T> = T | ((previous: T) => T)
type Dispatch<T> = (value: T) => void
type StateOptions<T> = SignalOptions<T>

export const _$compiledUseState = <T>(
  slot: string,
  initial: T | (() => T),
  options?: StateOptions<T>,
): [CompiledSignalHandle<T>, Dispatch<SetStateAction<T>>] =>
  _$compiledSetup(slot, () => {
    const value = typeof initial === 'function' ? (initial as () => T)() : initial
    const state = _$compiledStateSignal(value, options)
    const setState: Dispatch<SetStateAction<T>> = next => {
      state.set(typeof next === 'function' ? (next as (previous: T) => T)(state.peek()) : next)
    }
    return [state, setState]
  })

/** Ref.value is a tracked read; signal.value remains the explicit untracked cache. */
export const ref = <T>(value: T, options?: SignalOptions<T>): CompactRef<T> => {
  const state = signal(value, options)
  Object.defineProperty(state, '__rue_ref__', { value: true })
  Object.defineProperty(state, 'value', {
    configurable: true,
    enumerable: true,
    get: () => state.get(),
    set: (next: T) => state.set(next),
  })
  definePrimitiveCoercion(state, () => state.get())
  return state as CompactRef<T>
}

export const customRef = <T>(factory: CustomRefFactory<T>): CompactRef<T> => {
  const dependency = signal<T>(undefined as T)
  const track = dependency.get.bind(dependency)
  const trigger = dependency.trigger.bind(dependency)
  const access = factory(() => {
    track()
  }, trigger)

  dependency.get = access.get
  dependency.peek = () => untrack(access.get)
  dependency.set = access.set
  dependency.update = updater => dependency.set(updater(dependency.peek()))
  Object.defineProperty(dependency, '__rue_ref__', { value: true })
  Object.defineProperty(dependency, 'value', {
    configurable: true,
    enumerable: true,
    get: access.get,
    set: access.set,
  })
  return dependency as CompactRef<T>
}

export function computed<T>(read: ComputedGetter<T>): ReadonlyCompactComputed<T>
export function computed<T>(options: WritableComputedOptions<T>): CompactComputed<T>
export function computed<T>(options: ReadonlyComputedOptions<T>): ReadonlyCompactComputed<T>
export function computed<T>(
  input: ComputedInput<T>,
): CompactComputed<T> | ReadonlyCompactComputed<T> {
  const options: ComputedOptions<T> =
    typeof input === 'function' ? { get: input } : (input as ComputedOptions<T>)
  if (options == null || typeof options.get !== 'function') {
    throw new TypeError('computed() requires a getter function or an options object with get().')
  }
  if (options.set !== undefined && typeof options.set !== 'function') {
    throw new TypeError('computed() setter must be a function.')
  }

  const handle = createComputed(getSharedReactiveRuntime(), options)
  if (options.set === undefined) {
    Object.defineProperty(handle, 'value', {
      configurable: true,
      enumerable: true,
      get: () => handle.get(),
    })
  } else {
    Object.defineProperty(handle, 'value', {
      configurable: true,
      enumerable: true,
      get: () => handle.get(),
      set: (next: T) => handle.set(next),
    })
  }

  definePrimitiveCoercion(handle, () => handle.get())
  onOwnerCleanup(() => handle.dispose())
  return handle as CompactComputed<T> | ReadonlyCompactComputed<T>
}

export const onMounted = (callback: () => void): void => {
  if (getCurrentOwner() === undefined) queueMicrotask(callback)
  else registerOwnerLifecycle('mounted', callback)
}

export const onUnmounted = (callback: () => void): void => {
  if (getCurrentOwner() !== undefined) registerOwnerLifecycle('unmounted', callback)
}

export const onBeforeMount = (callback: () => void): void => {
  registerOwnerLifecycle('beforeMount', callback)
}
export const onBeforeUpdate = (callback: () => void): void => {
  registerOwnerLifecycle('beforeUpdate', callback)
}
export const onUpdated = (callback: () => void): void => {
  registerOwnerLifecycle('updated', callback)
}
export const onBeforeUnmount = (callback: () => void): void => {
  registerOwnerLifecycle('beforeUnmount', callback)
}

export const shallowRef = ref
export const isRef = (value: unknown): value is CompactRef<unknown> | ReadonlyCompactRef<unknown> =>
  value != null && typeof value === 'object' && '__rue_ref__' in value && value.__rue_ref__ === true
export const unref = <T>(value: T | CompactRef<T> | ReadonlyCompactRef<T>): T =>
  isRef(value) ? (value.value as T) : (value as T)
export const toValue = <T>(value: T | (() => T) | CompactRef<T> | ReadonlyCompactRef<T>): T =>
  typeof value === 'function' ? (value as () => T)() : unref(value)
// Record explicit invalidations until each scheduled watcher has observed them.
const refRefreshVersions = new WeakMap<object, number>()
let refreshVersion = 0
export const triggerRef = (value: CompactRef<unknown> | ReadonlyCompactRef<unknown>): void => {
  refRefreshVersions.set(value, ++refreshVersion)
  value.trigger()
}

export type { WatchFlush, WatchOptions, WatchCallback } from '../runtime-core/js-reactive/types'
export type WatchCleanupRegistrar = (cleanupFn: () => void) => void

export type WatchSource<T = unknown> =
  | { get(): T }
  | { readonly __rue_ref__: true; readonly value: T }
  | (() => T)

export type WatchSourceValue<T> = T extends WatchSource<infer TValue> ? TValue : T

export type WatchMultiValues<TSources extends readonly unknown[]> = {
  -readonly [K in keyof TSources]: WatchSourceValue<TSources[K]>
}

interface WatchRunnerConfig<T> {
  directSources?: readonly unknown[]
  fallbackEquals?: (previous: T, next: T) => boolean
  snapshot?: (value: T) => T
  initialOld?: () => unknown
}

const createWatchCleanups = () => {
  let disposed = false
  let runVersion = 0
  let cleanups: Array<() => void> = []

  const flushCleanups = (): void => {
    if (cleanups.length === 0) return
    const pending = cleanups
    cleanups = []
    untrack(() => {
      for (const cleanup of pending) {
        try {
          cleanup()
        } catch {}
      }
    })
  }

  const run = (callback: (onCleanup: WatchCleanupRegistrar) => unknown): void => {
    flushCleanups()
    if (disposed) return
    const currentVersion = ++runVersion
    const registerCleanup: WatchCleanupRegistrar = fn => {
      if (typeof fn !== 'function') return
      if (disposed || currentVersion !== runVersion) {
        untrack(() => {
          try {
            fn()
          } catch {}
        })
        return
      }
      cleanups.push(fn)
    }
    const returned = callback(registerCleanup)
    if (typeof returned === 'function') registerCleanup(returned as () => void)
  }

  const dispose = () => {
    disposed = true
    flushCleanups()
  }
  return { run, dispose }
}

const createWatchSchedule = (
  options: WatchEffectOptions,
  getHandle: () => EffectHandle | undefined,
) => {
  let disposed = false
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let postScheduled = false
  let pendingImmediate: (() => void) | undefined
  let pendingPostRunner: (() => void) | undefined
  const usePostFlush =
    options.scheduler === undefined &&
    typeof options.debounce !== 'number' &&
    options.flush === 'post'

  const clearDebounceTimer = (): void => {
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer)
      debounceTimer = undefined
    }
  }

  const isFlushPending = (): boolean => {
    const sched = getSharedReactiveStorage().scheduler
    return (
      sched.flushing ||
      sched.drainScheduled ||
      (sched.state.batchDepth > 0 && sched.pending.size > 0)
    )
  }

  const flushPost = (): void => {
    postScheduled = false
    if (disposed) {
      pendingImmediate = undefined
      pendingPostRunner = undefined
      return
    }
    const immediateTask = pendingImmediate
    pendingImmediate = undefined
    immediateTask?.()
    const runner = pendingPostRunner
    pendingPostRunner = undefined
    if (runner && !disposed) runner()
  }

  const schedulePost = (): void => {
    if (postScheduled || disposed) return
    postScheduled = true
    if (isFlushPending()) {
      getSharedReactiveRuntime().nextTick(flushPost)
    } else {
      Promise.resolve().then(() => {
        if (!postScheduled || disposed) return
        if (isFlushPending()) getSharedReactiveRuntime().nextTick(flushPost)
        else flushPost()
      })
    }
  }

  const rearmForNextInvalidation = (): void => {
    const handle = getHandle()
    if (handle === undefined) return
    const storage = getSharedReactiveStorage()
    const record = storage.effects.get(handle.id)
    if (record === undefined) return
    const node = record[3]
    for (const [computedNode] of graphPendingComputedEffects(storage.graph, node)) {
      graphMarkNodeDirty(storage.graph, computedNode)
    }
    graphMarkNodeClean(storage.graph, node)
  }

  let scheduler: ((runner: () => void) => void) | undefined
  if (options.scheduler !== undefined) {
    scheduler = options.scheduler
  } else if (typeof options.debounce === 'number') {
    const delay = options.debounce
    scheduler = runner => {
      clearDebounceTimer()
      rearmForNextInvalidation()
      debounceTimer = setTimeout(() => {
        debounceTimer = undefined
        if (!disposed) runner()
      }, delay)
    }
  } else if (options.flush === 'sync') {
    scheduler = runner => runner()
  } else if (usePostFlush) {
    scheduler = runner => {
      pendingPostRunner = runner
      schedulePost()
    }
  }

  return {
    scheduler: scheduler && ((runner: () => void) => (getHandle() ? scheduler(runner) : runner())),
    immediate(run: () => void) {
      if (usePostFlush) {
        pendingImmediate = run
        schedulePost()
      } else run()
    },
    dispose() {
      disposed = true
      clearDebounceTimer()
      postScheduled = false
      pendingImmediate = undefined
      pendingPostRunner = undefined
    },
  }
}

export const watchEffect = (
  callback: (onCleanup: WatchCleanupRegistrar) => unknown,
  options?: WatchEffectOptions | null,
): EffectHandle => {
  const cleanups = createWatchCleanups()
  let handle: EffectHandle | undefined
  const schedule = createWatchSchedule(options ?? {}, () => handle)
  handle = effect(() => cleanups.run(callback), {
    scheduler: schedule.scheduler,
    onDispose() {
      schedule.dispose()
      cleanups.dispose()
    },
  })
  return handle
}

const runCompactWatch = <T>(
  read: () => T,
  callback: WatchCallback<T>,
  options: WatchOptions<T> = {},
  config: WatchRunnerConfig<T> = {},
): EffectHandle => {
  let initialized = false
  let autoStopped = false
  let stopAfterCreate = false
  let previous: T | undefined
  let effectHandle: EffectHandle | undefined
  const cleanups = createWatchCleanups()
  const schedule = createWatchSchedule(options, () => effectHandle)
  const equals = options.equals ?? config.fallbackEquals ?? Object.is
  let observedRefresh = refreshVersion
  const snapshot = config.snapshot

  const invokeCallback = (next: T, old: unknown): void => {
    cleanups.run(register => untrack(() => callback(next, old as T | undefined, register)))
    if (options.once) {
      autoStopped = true
      if (effectHandle !== undefined) effectHandle.dispose()
      else stopAfterCreate = true
    }
  }

  onOwnerCleanup(cleanups.dispose)

  effectHandle = effect(
    () => {
      const refreshed =
        observedRefresh !== refreshVersion &&
        config.directSources?.some(
          source => (refRefreshVersions.get(source as object) ?? 0) > observedRefresh,
        )
      observedRefresh = refreshVersion
      const next = read()
      const nextSnapshot = snapshot ? snapshot(next) : next
      if (!initialized) {
        previous = nextSnapshot
        initialized = true
        if (options.immediate) {
          const old = config.initialOld ? config.initialOld() : undefined
          schedule.immediate(() => invokeCallback(next, old))
        }
        return
      }
      const equal =
        (options.equals !== undefined || !refreshed) &&
        untrack(() => equals(previous as T, nextSnapshot))
      if (!equal) {
        const old = previous
        previous = nextSnapshot
        invokeCallback(next, old)
      } else if (options.equals !== undefined) {
        previous = nextSnapshot
      }
    },
    {
      scheduler: schedule.scheduler,
      onDispose: () => {
        schedule.dispose()
        if (!autoStopped) cleanups.dispose()
      },
    },
  )

  const dispose = (): void => {
    autoStopped = false
    cleanups.dispose()
    effectHandle?.dispose()
  }
  const handle = {
    id: effectHandle.id,
    dispose,
    free: dispose,
    [Symbol.dispose]: dispose,
  }
  if (stopAfterCreate) effectHandle.dispose()
  return handle
}

const isSignalLike = (value: unknown, atDepthLimit = false): value is { get(): unknown } => {
  if (typeof value !== 'object' || value === null) return false
  if (value instanceof Map || value instanceof WeakMap) return false
  try {
    if (!('get' in value)) return false
    if (isPlainObject(value) && enumerableKeys(value).some(key => key !== 'get')) return false
    const getter = atDepthLimit ? dataProperty(value, 'get') : Reflect.get(value, 'get')
    return typeof getter === 'function' && getter.length === 0
  } catch {
    return false
  }
}

const readSignalLike = (source: object): unknown => {
  try {
    const getter = Reflect.get(source, 'get')
    return typeof getter === 'function' ? Reflect.apply(getter, source, []) : undefined
  } catch {
    return undefined
  }
}

const isDirectObjectSource = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !isSignalLike(value) && !isRef(value)

const isPlainObject = (value: object): boolean => {
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const shallowArrayEqual = (previous: readonly unknown[], next: readonly unknown[]): boolean =>
  previous.length === next.length && previous.every((value, index) => Object.is(value, next[index]))

const enumerableKeys = (value: object) =>
  Reflect.ownKeys(value).filter(key => Object.prototype.propertyIsEnumerable.call(value, key))

// At the depth boundary, recognize data properties without invoking an arbitrary accessor.
const dataProperty = (value: object, key: PropertyKey): unknown => {
  if (!(key in value)) return undefined
  for (let obj: object | null = value; obj; obj = Object.getPrototypeOf(obj)) {
    const descriptor = Object.getOwnPropertyDescriptor(obj, key)
    if (descriptor) return descriptor.value
  }
  return undefined
}

// Only collection keys and Set members need the original handle for identity.
// Keep it out of the enumerable snapshot so comparison never reads its live value.
type WatchSnapshots = WeakMap<object, object | undefined>

const cloneDeepAndTrack = <T>(root: T, limit: number, snapshots: WatchSnapshots): T => {
  // An alias reached with a different remaining depth needs a different snapshot.
  const levels = new Map<number, WeakMap<object, unknown>>()
  const handles = new WeakSet<object>()
  const members = new Map<number, WeakMap<object, object>>()
  const visitMember = (input: unknown, depth: number): unknown => {
    const value = visit(input, depth)
    if (typeof input !== 'object' || input === null || !handles.has(input)) return value
    let cache = members.get(depth)
    if (!cache) members.set(depth, (cache = new WeakMap()))
    const cached = cache.get(input)
    if (cached) return cached
    const sample = { value }
    cache.set(input, sample)
    snapshots.set(sample, input)
    return sample
  }
  const visit = (input: unknown, depth: number): unknown => {
    if (typeof input !== 'object' || input === null) return input
    let value: unknown = input
    let wrappers: Map<object, WeakMap<object, unknown>> | undefined
    const finish = (result: unknown) => {
      if (wrappers) for (const [wrapper, cache] of wrappers) cache.set(wrapper, result)
      return result
    }
    while (typeof value === 'object' && value !== null) {
      let seen = levels.get(depth)
      if (!seen) levels.set(depth, (seen = new WeakMap()))
      if (wrappers?.has(value)) return finish(value)
      if (seen.has(value)) return finish(seen.get(value))

      const signal = isSignalLike(value, depth <= 0)
      const refLike =
        !signal && (depth <= 0 ? dataProperty(value, '__rue_ref__') === true : isRef(value))
      if (signal || refLike) {
        // A chain consisting entirely of wrappers ends at its first repeated handle.
        handles.add(value)
        seen.set(value, value)
        wrappers ??= new Map()
        wrappers.set(value, seen)
        value = signal ? readSignalLike(value) : Reflect.get(value, 'value')
        if (depth <= 0) return finish(value)
        depth--
        continue
      }
      if (depth <= 0) break

      let copy: object
      if (Array.isArray(value)) {
        const array: unknown[] = []
        array.length = value.length
        copy = array
      } else if (value instanceof Date) copy = new Date(value.getTime())
      else if (value instanceof RegExp) copy = new RegExp(value.source, value.flags)
      else if (value instanceof Map) copy = new Map()
      else if (value instanceof Set) copy = new Set()
      else if (isPlainObject(value)) copy = Object.create(Object.getPrototypeOf(value))
      else break

      seen.set(value, copy)
      finish(copy)
      snapshots.set(copy, undefined)
      if (value instanceof Map && copy instanceof Map) {
        for (const [key, entry] of value)
          copy.set(visitMember(key, depth - 1), visit(entry, depth - 1))
      } else if (value instanceof Set && copy instanceof Set) {
        for (const entry of value) copy.add(visitMember(entry, depth - 1))
      }
      for (const key of enumerableKeys(value)) {
        Object.defineProperty(copy, key, {
          value: visit(Reflect.get(value, key), depth - 1),
          enumerable: true,
          writable: true,
          configurable: true,
        })
      }
      return copy
    }
    return finish(value)
  }
  return visit(root, limit) as T
}

const deepEqual = (
  previous: unknown,
  next: unknown,
  snapshots: WatchSnapshots,
  seen = new WeakMap<object, WeakSet<object>>(),
): boolean => {
  if (Object.is(previous, next)) return true
  if (typeof previous !== typeof next || previous === null || next === null) return false
  if (typeof previous !== 'object' || typeof next !== 'object') return false
  if (!snapshots.has(previous) || !snapshots.has(next)) return false
  if (snapshots.get(previous) !== snapshots.get(next)) return false
  let partners = seen.get(previous)
  if (partners?.has(next)) return true
  if (!partners) seen.set(previous, (partners = new WeakSet()))
  partners.add(next)

  try {
    const keys = enumerableKeys(previous)
    if (
      keys.length !== enumerableKeys(next).length ||
      !keys.every(
        key =>
          Object.prototype.propertyIsEnumerable.call(next, key) &&
          deepEqual(Reflect.get(previous, key), Reflect.get(next, key), snapshots, seen),
      )
    )
      return false

    if (Array.isArray(previous) || Array.isArray(next)) {
      return Array.isArray(previous) && Array.isArray(next) && previous.length === next.length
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
          if (!deepEqual(prevValue, next.get(key), snapshots, seen)) return false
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
            deepEqual(prevKey, nextKey, snapshots, seen) &&
            deepEqual(prevValue, nextValue, snapshots, seen),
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
          deepEqual(prevValue, nextValue, snapshots, seen),
        )
        if (matchIndex === -1) return false
        unmatchedNext.splice(matchIndex, 1)
      }
      return true
    }

    return isPlainObject(previous) && isPlainObject(next)
  } finally {
    partners.delete(next)
  }
}

const resolveDeepDepth = (deep: boolean | number | undefined): number | undefined => {
  if (typeof deep === 'number') return Math.max(0, deep)
  if (deep === true) return Infinity
  if (deep === false) return 0
  return undefined
}

const resolveSourceItem = (source: unknown): unknown => {
  if (typeof source === 'function') return Reflect.apply(source, undefined, [])
  if (isSignalLike(source)) return readSignalLike(source)
  if (isRef(source)) return source.value
  return source
}

const watchSingle = <T>(
  read: () => T,
  callback: WatchCallback<T>,
  options?: WatchOptions<T> | null,
  directSources?: readonly unknown[],
): EffectHandle => {
  const depth = resolveDeepDepth(options?.deep) ?? 0
  if (!(depth > 0)) return runCompactWatch(read, callback, options ?? {}, { directSources })
  const snapshots: WatchSnapshots = new WeakMap()
  return runCompactWatch(read, callback, options ?? {}, {
    directSources,
    snapshot: value => cloneDeepAndTrack(value, depth, snapshots),
    fallbackEquals: (previous, next) => deepEqual(previous, next, snapshots),
  })
}

export const watchFn = <T>(
  read: () => T,
  callback: WatchCallback<T>,
  options?: WatchOptions<T> | null,
): EffectHandle => watchSingle(read, callback, options)

export const watchSignal = <T>(
  source: CompiledSignalHandle<T>,
  callback: WatchCallback<T>,
  options?: WatchOptions<T> | null,
): EffectHandle =>
  runCompactWatch(() => source.get(), callback, options ?? {}, { directSources: [source] })

export const watchPath = <T>(
  source: import('../runtime-core/reactive-kernel/signal').SignalHandle<T>,
  path: string | readonly PropertyKey[],
  callback: WatchCallback<unknown>,
  options?: WatchOptions<unknown> | null,
): EffectHandle => runCompactWatch(() => source.getPath(path), callback, options ?? {})

/** Public watch supporting getter, ref/signal/computed, reactive objects, and multi-source arrays. */
export function watch<TSources extends readonly unknown[]>(
  source: readonly [...TSources],
  callback: {
    bivarianceHack(
      next: WatchMultiValues<TSources>,
      previous: { -readonly [K in keyof TSources]: WatchSourceValue<TSources[K]> | undefined },
      onCleanup: WatchCleanupRegistrar,
    ): unknown
  }['bivarianceHack'],
  options?: WatchOptions<WatchMultiValues<TSources>> | null,
): EffectHandle
export function watch<T>(
  source: WatchSource<T>,
  callback: WatchCallback<T>,
  options?: WatchOptions<T> | null,
): EffectHandle
export function watch<T>(
  source: T,
  callback: WatchCallback<T>,
  options?: WatchOptions<T> | null,
): EffectHandle
export function watch(
  source: unknown,
  callback: WatchCallback<any>,
  options?: WatchOptions<any> | null,
): EffectHandle {
  const resolvedOptions = options ?? {}

  if (Array.isArray(source)) {
    const hasDirectObject =
      resolvedOptions.deep !== false && source.some(item => isDirectObjectSource(item))
    const depth = resolveDeepDepth(resolvedOptions.deep) ?? (hasDirectObject ? Infinity : 0)
    const snapshots: WatchSnapshots | undefined = depth > 0 ? new WeakMap() : undefined
    return runCompactWatch(() => source.map(resolveSourceItem), callback, resolvedOptions, {
      directSources: source,
      fallbackEquals: snapshots
        ? (previous, next) => deepEqual(previous, next, snapshots)
        : shallowArrayEqual,
      snapshot: snapshots
        ? values => cloneDeepAndTrack(values, depth + 1, snapshots)
        : values => values.slice(),
      initialOld: () => Array.from({ length: source.length }, () => undefined),
    })
  }

  if (typeof source === 'function')
    return watchFn(() => Reflect.apply(source, undefined, []), callback, options)
  if (isSignalLike(source))
    return watchSingle(() => readSignalLike(source), callback, options, [source])
  if (isRef(source)) return watchSingle(() => source.value, callback, options, [source])
  return watchFn(
    () => source,
    callback,
    typeof source === 'object' && source !== null && resolvedOptions.deep === undefined
      ? { ...resolvedOptions, deep: true }
      : resolvedOptions,
  )
}
