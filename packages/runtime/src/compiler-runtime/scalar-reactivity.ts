import { place } from './block-position'
type Subscription = (() => void) & {
  dependencies: Set<Set<Subscription>>
  disposed: boolean
}
type Subscriber = Subscription
import { signal as kernelSignal, type SignalOptions } from '../runtime-core/compiled'
let activeSubscriber: Subscription | undefined
const bridged = new WeakMap<object, Set<Subscription>>()
const bridge = globalThis as typeof globalThis & {
  __rue_s__?: (source: object, trigger?: boolean) => boolean
  __rue_s_has__?: (source: object) => boolean
  __rue_su__?: <T>(callback: () => T) => T
}
const clearSubscriberDependencies = (subscriber: Subscription): void => {
  for (const dependency of subscriber.dependencies) dependency.delete(subscriber)
  subscriber.dependencies.clear()
}
const notify = (subscribers?: Set<Subscription>) => {
  if (!subscribers) return
  for (const subscriber of Array.from(subscribers)) {
    if (!subscriber.disposed && subscribers.has(subscriber)) subscriber()
  }
}
const track = (subscribers: Set<Subscription>) => {
  if (!activeSubscriber || activeSubscriber.disposed) return false
  subscribers.add(activeSubscriber)
  activeSubscriber.dependencies.add(subscribers)
  return true
}
bridge.__rue_s__ = (source, trigger) => {
  if (trigger) {
    notify(bridged.get(source))
    return false
  }
  if (!activeSubscriber || activeSubscriber.disposed) return false
  let subscribers = bridged.get(source)
  if (!subscribers) bridged.set(source, (subscribers = new Set()))
  return track(subscribers)
}
bridge.__rue_s_has__ = source => (bridged.get(source)?.size ?? 0) > 0
bridge.__rue_su__ = <T>(callback: () => T): T => {
  const saved = activeSubscriber
  activeSubscriber = undefined
  try {
    return callback()
  } finally {
    activeSubscriber = saved
  }
}
const runScalarSubscriber = (subscriber: Subscription, callback: () => void): void => {
  if (subscriber.disposed) return
  clearSubscriberDependencies(subscriber)
  const saved = activeSubscriber
  activeSubscriber = subscriber
  try {
    callback()
  } finally {
    activeSubscriber = saved
    if (subscriber.disposed) clearSubscriberDependencies(subscriber)
  }
}
let activeCleanups: Array<() => void> | undefined

export interface CompiledScalarSignal<T> {
  get(): T
  peek(): T
  set(value: T): void
  update(update: (value: T) => T): void
  trigger(): void
  dispose(): void
}

export const _$compiledScalarSignal = <T>(initial: T): CompiledScalarSignal<T> => {
  let value = initial
  const subscribers = new Set<Subscriber>()
  return {
    get() {
      track(subscribers)
      return value
    },
    peek: () => value,
    set(next) {
      if (Object.is(value, next)) return
      value = next
      notify(subscribers)
    },
    update(update) {
      this.set(update(value))
    },
    trigger() {
      notify(subscribers)
    },
    dispose: () => subscribers.clear(),
  }
}

export const _$compiledBridgeSignal = <T>(initial: T, options?: SignalOptions<T> | null) => {
  return kernelSignal(initial, options)
}

export const _$compiledScalarText = (node: { textContent: string | null }, read: () => unknown) => {
  let previous: string | undefined
  const update = (() => {
    if (update.disposed) return
    runScalarSubscriber(update, () => {
      const raw = read()
      if (update.disposed) return
      const next = raw == null || typeof raw === 'boolean' ? '' : String(raw)
      if (!Object.is(previous, next)) node.textContent = previous = next
    })
  }) as Subscription
  update.dependencies = new Set()
  update.disposed = false
  const dispose = () => {
    if (update.disposed) return
    update.disposed = true
    clearSubscriberDependencies(update)
  }
  activeCleanups?.push(dispose)
  try {
    update()
  } catch (error) {
    dispose()
    throw error
  }
}

export const _$compiledScalarEffect = (callback: () => unknown) => {
  const run = (() => {
    if (run.disposed) return
    runScalarSubscriber(run, () => {
      callback()
    })
  }) as Subscription
  run.dependencies = new Set()
  run.disposed = false
  const dispose = () => {
    if (run.disposed) return
    run.disposed = true
    clearSubscriberDependencies(run)
  }
  activeCleanups?.push(dispose)
  try {
    run()
  } catch (error) {
    dispose()
    throw error
  }
  return { dispose }
}

export const _$compiledScalarCleanup = (cleanup: () => void): void => {
  activeCleanups?.push(cleanup)
}

type ScalarSetup = (parent: ParentNode | null) => readonly [Node | null, Node | null]
export const _$compiledScalarRoot = (setup: ScalarSetup) => {
  let first: Node | null = null
  let mounted = false
  let disposed = false
  const cleanups: Array<() => void> = []
  const dispose = () => {
    if (disposed) return
    disposed = true
    for (const cleanup of cleanups.splice(0)) cleanup()
    first?.parentNode?.removeChild(first)
    first = null
  }
  return {
    get first() {
      return first
    },
    get last() {
      return first
    },
    __rue_cleanup_bucket: cleanups,
    __rue_compiled_mount(parent: ParentNode | null, before: Node | null = null) {
      if (disposed || mounted) throw new Error('[rue] invalid scalar block mount')
      mounted = true
      const saved = activeCleanups
      activeCleanups = cleanups
      try {
        ;[first] = setup(parent)
      } catch (error) {
        dispose()
        throw error
      } finally {
        activeCleanups = saved
      }
      if (parent && first) place(parent, first, before)
      return first
    },
    dispose,
  }
}
