import { resolveDOMHostParentContext } from './dom.browser'
import { trackFormControlEvent } from './form-controls'

type CompiledDelegatedHandler = (event: Event) => unknown
type CompiledDelegatedHandlerRead = () => CompiledDelegatedHandler | null | undefined

type DelegatedTarget = EventTarget & { parentNode?: Node | null }
type DelegatedRegistration = {
  read: CompiledDelegatedHandlerRead
  root: EventTarget
  type: string
  next?: DelegatedRegistration
}

const delegatedHandlers = Symbol('rue.compiledDelegatedHandlers')
const delegatedDispatchers = Symbol('rue.compiledDelegatedDispatchers')
type DelegatedHandlerTarget = EventTarget & {
  [delegatedHandlers]?: DelegatedRegistration
  [delegatedDispatchers]?: Map<string, EventListener>
}
const roots = new WeakMap<EventTarget, Map<string, EventListener>>()
const ownerlessListenerRoots = new WeakMap<EventTarget, EventTarget>()
const armedRoots = new WeakMap<Event, EventTarget | Set<EventTarget>>()

const readHandler = (target: EventTarget, type: string): DelegatedRegistration | undefined => {
  let registration = (target as DelegatedHandlerTarget)[delegatedHandlers]
  while (registration !== undefined && registration.type !== type) registration = registration.next
  return registration
}

const armEvent = (event: Event, root: EventTarget): void => {
  const existing = armedRoots.get(event)
  if (existing === undefined) {
    armedRoots.set(event, root)
    return
  }
  if (existing === root) return
  if (existing instanceof Set) {
    existing.add(root)
    return
  }
  armedRoots.set(event, new Set([existing, root]))
}

const isEventArmed = (event: Event, root: EventTarget): boolean => {
  const existing = armedRoots.get(event)
  if (existing === undefined) return false
  return existing === root || (existing instanceof Set && existing.has(root))
}

const isRootInEventPath = (event: Event, root: EventTarget, target: EventTarget): boolean => {
  if (typeof event.composedPath === 'function') {
    const composed = event.composedPath()
    if (composed.length > 0) return composed.includes(root)
  }
  let current = target as DelegatedTarget | null
  while (current != null) {
    if (current === root) return true
    current = current.parentNode as DelegatedTarget | null
  }
  return false
}

const invokeWithCurrentTarget = (
  event: Event,
  target: EventTarget,
  handler: CompiledDelegatedHandler,
): void => {
  if (event.currentTarget === target) {
    handler(event)
    return
  }
  const previousDescriptor = Object.getOwnPropertyDescriptor(event, 'currentTarget')
  let redefined = false
  try {
    Object.defineProperty(event, 'currentTarget', {
      configurable: true,
      get: () => target,
    })
    redefined = true
  } catch {
    // Ignore when event is non-extensible or currentTarget cannot be redefined.
  }
  try {
    handler(event)
  } finally {
    if (redefined) {
      if (previousDescriptor) Object.defineProperty(event, 'currentTarget', previousDescriptor)
      else delete (event as { currentTarget?: EventTarget | null }).currentTarget
    }
  }
}

const eventPath = (event: Event, root: EventTarget): EventTarget[] => {
  const composed = typeof event.composedPath === 'function' ? event.composedPath() : []
  if (composed.length > 0 && composed.includes(root)) return composed

  const path: EventTarget[] = []
  let current = event.target as DelegatedTarget | null
  while (current != null) {
    path.push(current)
    if (current === root) break
    current = current.parentNode as DelegatedTarget | null
  }
  return path
}

const canListen = (value: unknown): value is EventTarget =>
  value != null && typeof (value as EventTarget).addEventListener === 'function'

const hasTargetDispatcher = (target: EventTarget, type: string): boolean =>
  (target as DelegatedHandlerTarget)[delegatedDispatchers]?.has(type) === true

const ensureTargetDispatcher = (target: EventTarget, type: string): void => {
  const handlerTarget = target as DelegatedHandlerTarget
  let dispatchers = handlerTarget[delegatedDispatchers]
  if (!dispatchers) {
    dispatchers = new Map()
    handlerTarget[delegatedDispatchers] = dispatchers
  }
  if (dispatchers.has(type)) return

  const listener: EventListener = event => {
    const registration = readHandler(target, type)
    if (!registration) return
    if (!isEventArmed(event, registration.root)) return
    if (!isRootInEventPath(event, registration.root, target)) return
    const handler = registration.read()
    if (typeof handler === 'function') invokeWithCurrentTarget(event, target, handler)
  }
  dispatchers.set(type, listener)
  target.addEventListener(type, listener)
}

const removeTargetDispatcher = (target: EventTarget, type: string): void => {
  const dispatchers = (target as DelegatedHandlerTarget)[delegatedDispatchers]
  const listener = dispatchers?.get(type)
  if (!listener) return
  dispatchers!.delete(type)
  if (canListen(target)) target.removeEventListener(type, listener)
}

const dispatch = (root: EventTarget, type: string, event: Event): void => {
  trackFormControlEvent(event)
  armEvent(event, root)
  for (const target of eventPath(event, root)) {
    const registration = readHandler(target, type)
    if (registration?.root === root) {
      if (target === root && event.target === root) {
        if (!hasTargetDispatcher(target, type)) {
          const handler = registration.read()
          if (typeof handler === 'function') invokeWithCurrentTarget(event, target, handler)
        }
      } else if (canListen(target)) {
        ensureTargetDispatcher(target, type)
      } else {
        const handler = registration.read()
        if (typeof handler === 'function') invokeWithCurrentTarget(event, target, handler)
        if (event.cancelBubble) break
      }
    }
    if (target === root || !event.bubbles) break
  }
}

/** Register a compiler-proven bubbling handler on a shared mount root. */
const registerCompiledDelegateEvent = (
  root: EventTarget | null | undefined,
  target: EventTarget,
  type: string,
  read: CompiledDelegatedHandlerRead,
  disposable: boolean,
): (() => void) | undefined => {
  const cachedOwnerlessRoot =
    !disposable && root != null ? ownerlessListenerRoots.get(root) : undefined
  const resolvedRoot =
    cachedOwnerlessRoot ??
    (typeof Node !== 'undefined' && root instanceof Node ? resolveDOMHostParentContext(root) : root)
  // An unassociated staging fragment is emptied when its children are committed, so a listener
  // installed on it would become unreachable. Mapped list fragments resolve to their stable host;
  // otherwise keep the listener on the target that actually moves into the document.
  const detachedStagingRoot =
    typeof DocumentFragment !== 'undefined' &&
    root instanceof DocumentFragment &&
    resolvedRoot === root
  const listenerRoot =
    detachedStagingRoot && canListen(target)
      ? target
      : canListen(resolvedRoot)
        ? resolvedRoot
        : canListen(target)
          ? target
          : null
  if (listenerRoot == null) return disposable ? () => {} : undefined
  if (!disposable && root != null && listenerRoot !== target) {
    ownerlessListenerRoots.set(root, listenerRoot)
  }

  const handlerTarget = target as DelegatedHandlerTarget
  const registration: DelegatedRegistration = {
    read,
    root: listenerRoot,
    type,
    next: handlerTarget[delegatedHandlers],
  }
  handlerTarget[delegatedHandlers] = registration
  let fallbackListener: EventListener | undefined
  let disposed = false
  const dispose = disposable
    ? () => {
        disposed = true
        if (fallbackListener && canListen(target))
          target.removeEventListener(type, fallbackListener)
        let current = handlerTarget[delegatedHandlers]
        if (current === registration) handlerTarget[delegatedHandlers] = registration.next
        else {
          while (current?.next !== undefined && current.next !== registration)
            current = current.next
          if (current?.next === registration) current.next = registration.next
        }
        if (readHandler(target, type) === undefined) {
          removeTargetDispatcher(target, type)
        }
      }
    : undefined

  if (
    disposable &&
    typeof Node !== 'undefined' &&
    listenerRoot instanceof Node &&
    target instanceof Node &&
    listenerRoot !== target
  ) {
    queueMicrotask(() => {
      if (disposed || listenerRoot.contains(target) || !canListen(target)) return
      fallbackListener = event => {
        const handler = read()
        if (typeof handler === 'function') invokeWithCurrentTarget(event, target, handler)
      }
      target.addEventListener(type, fallbackListener)
    })
  }

  let rootListeners = roots.get(listenerRoot)
  if (!rootListeners) {
    rootListeners = new Map()
    roots.set(listenerRoot, rootListeners)
  }
  if (rootListeners.has(type)) return dispose

  const listener: EventListener = event => dispatch(listenerRoot, type, event)
  rootListeners.set(type, listener)
  listenerRoot.addEventListener(type, listener, true)
  return dispose
}

/** Register a delegated handler that can be explicitly removed before its node is discarded. */
export const _$compiledDelegateEvent = (
  root: EventTarget | null | undefined,
  target: EventTarget,
  type: string,
  read: CompiledDelegatedHandlerRead,
): (() => void) => registerCompiledDelegateEvent(root, target, type, read, true)!

/** Compiler-proven ownerless row registration retained only by its weak target key. */
export const _$compiledDelegateEventOwnerless = (
  root: EventTarget | null | undefined,
  target: EventTarget,
  type: string,
  read: CompiledDelegatedHandlerRead,
): void => {
  registerCompiledDelegateEvent(root, target, type, read, false)
}
