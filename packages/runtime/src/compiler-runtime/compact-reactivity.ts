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
export type ReadonlyCompactComputed<T> = Omit<
  ComputedHandle<T>,
  'value' | 'set' | 'update' | '__isReadonly__' | '__rue_ref__'
> & {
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

const throwReadonlyComputedError = (): never => {
  throw new TypeError('Write operation failed: computed value is readonly')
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
    Object.defineProperty(handle, 'set', {
      configurable: true,
      value: throwReadonlyComputedError,
    })
    Object.defineProperty(handle, 'update', {
      configurable: true,
      value: throwReadonlyComputedError,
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

export const watchEffect = (callback: () => void | (() => void)) => effect(callback)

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
export const triggerRef = (value: CompactRef<unknown> | ReadonlyCompactRef<unknown>): void =>
  value.trigger()

export type WatchFlush = 'pre' | 'post' | 'sync'
export type WatchCleanupRegistrar = (cleanupFn: () => void) => void

export interface WatchOptions<T = unknown> {
  immediate?: boolean
  deep?: boolean | number
  flush?: WatchFlush
  once?: boolean
  debounce?: number
  scheduler?: (run: () => void) => void
  equals?: (previous: T, next: T) => boolean
}

export type WatchCallback<T = unknown> = {
  bivarianceHack(next: T, previous: T | undefined, onCleanup: WatchCleanupRegistrar): unknown
}['bivarianceHack']

export type WatchSource<T = unknown> =
  | { get(): T }
  | { readonly __rue_ref__: true; readonly value: T }
  | (() => T)

export type WatchSourceValue<T> = T extends WatchSource<infer TValue> ? TValue : T

export type WatchMultiValues<TSources extends readonly unknown[]> = {
  -readonly [K in keyof TSources]: WatchSourceValue<TSources[K]>
}

interface WatchRunnerConfig<T> {
  fallbackEquals?: (previous: T, next: T) => boolean
  snapshot?: (value: T) => T
  initialOld?: () => unknown
}

const runCompactWatch = <T>(
  read: () => T,
  callback: WatchCallback<T>,
  options: WatchOptions<T> = {},
  config: WatchRunnerConfig<T> = {},
): EffectHandle => {
  let initialized = false
  let disposed = false
  let autoStopped = false
  let stopAfterCreate = false
  let previous: T | undefined
  let runVersion = 0
  let cleanups: Array<() => void> = []
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let postScheduled = false
  let pendingImmediate: (() => void) | undefined
  let pendingPostRunner: (() => void) | undefined
  let handle: EffectHandle | undefined
  let effectHandle: EffectHandle | undefined

  const equals = options.equals ?? config.fallbackEquals ?? Object.is
  const snapshot = config.snapshot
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

  const invokeCallback = (next: T, old: unknown): void => {
    if (disposed) return
    flushCleanups()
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
    const mockImpl = (
      callback as unknown as {
        getMockImplementation?: () => ((...args: unknown[]) => unknown) | undefined
      }
    ).getMockImplementation?.()
    const wantsCleanupArg =
      callback.length >= 3 || (typeof mockImpl === 'function' && mockImpl.length >= 3)
    let returnedCleanup: unknown
    untrack(() => {
      returnedCleanup = wantsCleanupArg
        ? callback(next, old as T | undefined, registerCleanup)
        : (callback as (next: T, previous: T | undefined) => unknown)(next, old as T | undefined)
    })
    if (typeof returnedCleanup === 'function') registerCleanup(returnedCleanup as () => void)
    if (options.once) {
      autoStopped = true
      if (effectHandle !== undefined) effectHandle.dispose()
      else stopAfterCreate = true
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
    if (immediateTask) immediateTask()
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
    const customScheduler = options.scheduler
    scheduler = runner => {
      if (!initialized) {
        runner()
        return
      }
      customScheduler(runner)
    }
  } else if (typeof options.debounce === 'number') {
    const delay = options.debounce
    scheduler = runner => {
      if (!initialized) {
        runner()
        return
      }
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
      if (!initialized) {
        runner()
        return
      }
      pendingPostRunner = runner
      schedulePost()
    }
  }

  const cleanupWatcher = (): void => {
    disposed = true
    runVersion += 1
    clearDebounceTimer()
    postScheduled = false
    pendingImmediate = undefined
    pendingPostRunner = undefined
    flushCleanups()
  }

  onOwnerCleanup(cleanupWatcher)

  effectHandle = effect(
    () => {
      const next = read()
      const nextSnapshot = snapshot ? snapshot(next) : next
      if (!initialized) {
        previous = nextSnapshot
        initialized = true
        if (options.immediate) {
          const old = config.initialOld ? config.initialOld() : undefined
          if (usePostFlush) {
            pendingImmediate = () => invokeCallback(next, old)
            schedulePost()
          } else {
            invokeCallback(next, old)
          }
        }
        return
      }
      const equal = equals(previous as T, nextSnapshot)
      if (!equal) {
        const old = previous
        previous = nextSnapshot
        invokeCallback(next, old)
      } else if (options.equals !== undefined) {
        previous = nextSnapshot
      }
    },
    {
      scheduler,
      onDispose: () => {
        clearDebounceTimer()
        postScheduled = false
        pendingImmediate = undefined
        pendingPostRunner = undefined
        if (!autoStopped) {
          disposed = true
          runVersion += 1
          flushCleanups()
        }
      },
    },
  )

  const dispose = (): void => {
    autoStopped = false
    cleanupWatcher()
    effectHandle?.dispose()
  }
  handle = {
    id: effectHandle.id,
    dispose,
    free: dispose,
    [Symbol.dispose]: dispose,
  }
  if (stopAfterCreate) effectHandle.dispose()
  return handle
}

const isSignalLike = (value: unknown): value is { get(): unknown } => {
  if (typeof value !== 'object' || value === null) return false
  if (value instanceof Map || value instanceof WeakMap) return false
  try {
    const getter = Reflect.get(value, 'get')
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

const cloneDeepAndTrack = <T>(
  value: T,
  depth: number,
  seen = new WeakMap<object, unknown>(),
): T => {
  if (typeof value !== 'object' || value === null) return value
  if (isSignalLike(value)) {
    const inner = readSignalLike(value)
    return (depth > 0 ? cloneDeepAndTrack(inner, depth - 1, seen) : inner) as T
  }
  if (isRef(value)) {
    const inner = value.value
    return (depth > 0 ? cloneDeepAndTrack(inner, depth - 1, seen) : inner) as T
  }
  if (depth <= 0) return value
  const cached = seen.get(value)
  if (cached !== undefined) return cached as T

  if (Array.isArray(value)) {
    const cloned: unknown[] = []
    cloned.length = value.length
    seen.set(value, cloned)
    for (let index = 0; index < value.length; index++) {
      if (index in value) cloned[index] = cloneDeepAndTrack(value[index], depth - 1, seen)
    }
    return cloned as T
  }

  if (value instanceof Date) return new Date(value.getTime()) as T
  if (value instanceof RegExp) return new RegExp(value.source, value.flags) as T

  if (value instanceof Map) {
    const cloned = new Map<unknown, unknown>()
    seen.set(value, cloned)
    for (const [key, entry] of value.entries()) {
      cloned.set(cloneDeepAndTrack(key, depth - 1, seen), cloneDeepAndTrack(entry, depth - 1, seen))
    }
    return cloned as T
  }

  if (value instanceof Set) {
    const cloned = new Set<unknown>()
    seen.set(value, cloned)
    for (const entry of value.values()) {
      cloned.add(cloneDeepAndTrack(entry, depth - 1, seen))
    }
    return cloned as T
  }

  if (isPlainObject(value)) {
    const proto = Object.getPrototypeOf(value)
    const cloned: Record<string, unknown> = proto === null ? Object.create(null) : {}
    seen.set(value, cloned)
    for (const key of Object.keys(value)) {
      cloned[key] = cloneDeepAndTrack((value as Record<string, unknown>)[key], depth - 1, seen)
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

/** Getter-only watch helper kept separate from multi-source and deep normalization for tree-shaking. */
export const watchFn = <T>(
  read: () => T,
  callback: WatchCallback<T>,
  options?: WatchOptions<T> | null,
): EffectHandle => runCompactWatch(read, callback, options ?? {})

export const watchSignal = <T>(
  source: CompiledSignalHandle<T>,
  callback: WatchCallback<T>,
  options?: WatchOptions<T> | null,
): EffectHandle => runCompactWatch(() => source.get(), callback, options ?? {})

export const watchPath = <T>(
  source: import('../runtime-core/reactive-kernel/signal').SignalHandle<T>,
  path: readonly PropertyKey[],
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
  const explicitDepth = resolveDeepDepth(resolvedOptions.deep)

  if (Array.isArray(source)) {
    const hasDirectObject =
      resolvedOptions.deep !== false && source.some(item => isDirectObjectSource(item))
    const depth = explicitDepth ?? (hasDirectObject ? Infinity : 0)
    const useDeep = depth > 0
    return runCompactWatch(
      () => source.map(resolveSourceItem),
      callback,
      resolvedOptions,
      useDeep
        ? {
            fallbackEquals: deepEqual,
            snapshot: values => values.map((value: unknown) => cloneDeepAndTrack(value, depth)),
            initialOld: () => Array.from({ length: source.length }, () => undefined),
          }
        : {
            fallbackEquals: shallowArrayEqual,
            initialOld: () => Array.from({ length: source.length }, () => undefined),
          },
    )
  }

  let getter: () => unknown
  let depth: number
  if (typeof source === 'function') {
    getter = () => Reflect.apply(source, undefined, [])
    depth = explicitDepth ?? 0
  } else if (isSignalLike(source)) {
    getter = () => readSignalLike(source)
    depth = explicitDepth ?? 0
  } else if (isRef(source)) {
    getter = () => source.value
    depth = explicitDepth ?? 0
  } else if (typeof source === 'object' && source !== null) {
    getter = () => source
    depth = explicitDepth ?? Infinity
  } else {
    getter = () => source
    depth = 0
  }

  return runCompactWatch(
    getter,
    callback,
    resolvedOptions,
    depth > 0
      ? {
          fallbackEquals: deepEqual,
          snapshot: value => cloneDeepAndTrack(value, depth),
        }
      : {},
  )
}
