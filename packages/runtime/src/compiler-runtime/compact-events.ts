import { resolveDOMHostParentContext } from './dom.browser'

const formControlEventTrackerKey = /* @__PURE__ */ Symbol.for('rue.fcEvt')
const formControlEventTrackerHolder = globalThis as typeof globalThis & {
  [formControlEventTrackerKey]?: (event: Event) => void
}

type CompiledDelegatedHandler = ((event: Event) => unknown) | EventListenerObject
type CompiledDelegatedHandlerRead = () => CompiledDelegatedHandler | null | undefined

type DelegatedTarget = EventTarget & { parentNode?: Node | null }
type DelegatedRegistration = {
  read: CompiledDelegatedHandlerRead
  root: EventTarget
  movable: boolean
  type: string
  next?: DelegatedRegistration
}

const delegatedHandlers = Symbol('rue.dh')
const delegatedDispatchers = Symbol('rue.dd')
type DelegatedHandlerTarget = EventTarget & {
  [delegatedHandlers]?: DelegatedRegistration
  [delegatedDispatchers]?: Map<string, EventListener>
}
const roots = /* @__PURE__ */ new WeakMap<
  EventTarget,
  Map<string, { listener: EventListener; count: number }>
>()
const ownerlessListenerRoots = /* @__PURE__ */ new WeakMap<EventTarget, EventTarget>()

const readHandler = (target: EventTarget, type: string): DelegatedRegistration | undefined => {
  let registration = (target as DelegatedHandlerTarget)[delegatedHandlers]
  while (registration !== undefined && registration.type !== type) registration = registration.next
  return registration
}

const invoke = (event: Event, target: EventTarget, read: CompiledDelegatedHandlerRead): void => {
  const handler = read()
  if (handler == null) return
  const isFunction = typeof handler === 'function'
  const callback = isFunction ? handler : handler.handleEvent
  if (typeof callback !== 'function') return
  const receiver = isFunction ? target : handler
  if (event.currentTarget === target) {
    callback.call(receiver, event)
    return
  }
  const previous = Object.getOwnPropertyDescriptor(event, 'currentTarget')
  let redefined = false
  try {
    Object.defineProperty(event, 'currentTarget', { configurable: true, get: () => target })
    redefined = true
  } catch {}
  try {
    callback.call(receiver, event)
  } finally {
    if (redefined) {
      if (previous) Object.defineProperty(event, 'currentTarget', previous)
      else delete (event as { currentTarget?: EventTarget | null }).currentTarget
    }
  }
}

const eventPath = (event: Event, root: EventTarget): EventTarget[] => {
  const composed = typeof event.composedPath === 'function' ? event.composedPath() : []
  if (composed.length > 0) return composed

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

const ensureTargetDispatcher = (target: EventTarget, type: string): void => {
  const handlerTarget = target as DelegatedHandlerTarget
  const dispatchers = (handlerTarget[delegatedDispatchers] ??= new Map())
  if (dispatchers.has(type)) return

  const listener: EventListener = event => {
    const registration = readHandler(target, type)
    if (!registration) return
    const path = eventPath(event, registration.root)
    if (!path.includes(registration.root)) {
      // A moved binding travels with its element. A removed element has no container on the path.
      if (!registration.movable || path.indexOf(target) + 1 >= path.length) return
    }
    invoke(event, target, registration.read)
  }
  dispatchers.set(type, listener)
  target.addEventListener(type, listener)
}

const dispatch = (root: EventTarget, type: string, event: Event): void => {
  formControlEventTrackerHolder[formControlEventTrackerKey]?.(event)
  for (const target of eventPath(event, root)) {
    const registration = readHandler(target, type)
    if (registration?.root === root) {
      if (canListen(target)) {
        ensureTargetDispatcher(target, type)
      } else {
        invoke(event, target, registration.read)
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
    movable: disposable,
    type,
    next: handlerTarget[delegatedHandlers],
  }
  handlerTarget[delegatedHandlers] = registration
  let rootListeners = roots.get(listenerRoot)
  if (!rootListeners) roots.set(listenerRoot, (rootListeners = new Map()))
  let shared = rootListeners.get(type)
  if (!shared) {
    const listener: EventListener = event => dispatch(listenerRoot, type, event)
    shared = { listener, count: 0 }
    rootListeners.set(type, shared)
    listenerRoot.addEventListener(type, listener, true)
  }
  shared.count++
  let disposed = false
  const dispose = disposable
    ? () => {
        if (disposed) return
        disposed = true
        if (--shared.count === 0) {
          listenerRoot.removeEventListener(type, shared.listener, true)
          rootListeners.delete(type)
        }
        let current = handlerTarget[delegatedHandlers]
        if (current === registration) handlerTarget[delegatedHandlers] = registration.next
        else {
          while (current?.next !== undefined && current.next !== registration)
            current = current.next
          if (current?.next === registration) current.next = registration.next
        }
        if (readHandler(target, type) === undefined) {
          const dispatchers = handlerTarget[delegatedDispatchers]
          const listener = dispatchers?.get(type)
          if (listener) {
            dispatchers!.delete(type)
            if (canListen(target)) target.removeEventListener(type, listener)
          }
        }
      }
    : undefined

  // Reserve the native listener position before callers can add their own listeners.
  // Bare nodes awaiting insertion can still be discarded without installing a listener.
  if (canListen(target)) {
    if (
      disposable &&
      typeof Node !== 'undefined' &&
      listenerRoot instanceof Node &&
      target instanceof Node &&
      listenerRoot !== target &&
      target.parentNode === null
    ) {
      queueMicrotask(() => {
        if (!disposed) ensureTargetDispatcher(target, type)
      })
    } else {
      ensureTargetDispatcher(target, type)
    }
  }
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
