import { bindFragmentRef, type FragmentRef } from './fragment-ref'
import { commitFragment } from './fragment-updates'
import {
  inheritActionPath,
  installActionStateEnvironment,
  type ActionStateEnvironment,
} from './action-state'
import { provideAppTarget } from './app'
import { withComponentErrorScope } from './component-errors'
import { runTransitionPhase, type ActiveTransition } from './builtins/transition-phase'
import {
  setOwnerEffectBoundary,
  createOwner,
  disposeOwner,
  renderEffect as effect,
  getCurrentOwner,
  onOwnerCleanup,
  isOwnerDeactivated,
  registerOwnerLifecycle,
  runWithOwner,
  untrack,
  runOwnerLifecycle,
  type CompiledOwner,
} from '../runtime-core/compiled'
import { computed } from './compact-reactivity'
import { createCompiledProps } from './props'
import { marker, scalar, svgNamespace } from './node-plan'
import {
  type Props,
  type ClaimPlan,
  type RootState,
  type ClaimContext,
  captureClaimError,
  mismatch,
  insert,
  advanceSkipped,
  take,
  claimMarker,
  finish,
  scoped,
  sync,
  type Range,
  openRange,
  removeRange,
  own,
  mountContent,
  disposeContent,
  moveContent,
  type OwnedRange,
} from './hydrate-range'
import { _$claimElement } from './hydrate-element'

export { type ClaimPlan, type ClaimContext, _$claimRange, _$claimList } from './hydrate-range'
export { _$claimElement } from './hydrate-element'
export { _$claimTransition, _$claimKeepAlive, _$claimTeleport } from './hydrate-builtins'

export type ClaimComponent = (props: Props) => ClaimPlan | Promise<ClaimPlan>
export interface HydrateRootOptions {
  actionState?: ActionStateEnvironment
  props?: Props
  parentOwner?: CompiledOwner
  onMismatch?: (message: string, container: Element) => void
}
export interface RueRootHandle {
  ready: Promise<void>
  unmount(removeDOM?: boolean): void
}
export interface ClaimRootHandle extends RueRootHandle {
  readonly disposed: boolean
  readonly owner: CompiledOwner
  updateProps(props: Props): void
}
// Owners are allocated parent first. Flush descendants before their ancestors even
// when the parent binding was the first effect invalidated in the batch.
const pendingUpdates = new Set<CompiledOwner>()
const flushUpdates = () => {
  const owners = Array.from(pendingUpdates).sort((a, b) => b - a)
  try {
    for (const owner of owners) {
      if (!pendingUpdates.delete(owner)) continue
      withComponentErrorScope(() => {
        try {
          runOwnerLifecycle(owner, 'updated')
        } catch (error) {
          if (!captureClaimError(error, owner)) throw error
        }
      })
    }
  } finally {
    if (pendingUpdates.size) queueMicrotask(flushUpdates)
  }
}

const installClaimBoundary = (owner: CompiledOwner, isRenderUpdate: () => boolean) =>
  setOwnerEffectBoundary(owner, run =>
    withComponentErrorScope(() => {
      try {
        if (isRenderUpdate() && !pendingUpdates.has(owner)) {
          if (pendingUpdates.size === 0) queueMicrotask(flushUpdates)
          pendingUpdates.add(owner)
          try {
            runOwnerLifecycle(owner, 'beforeUpdate')
          } catch (error) {
            pendingUpdates.delete(owner)
            throw error
          }
        }
        run()
      } catch (error) {
        if (!captureClaimError(error, owner)) throw error
      }
    }),
  )
export const _$claimText = (context: ClaimContext, id: string, read: () => unknown) => {
  const current = scoped(context, id)
  claimMarker(current, `t:${id}`)
  const next = current.claim ? advanceSkipped(current) : current.next
  // HTML parsing omits zero-length text nodes; the marker pair declares this exact slot.
  const text =
    current.claim && next?.nodeType === 3
      ? (take(current, 3, 'text') as Text)
      : current.claim && next?.nodeType === 8 && (next as Comment).data === marker(`t:${id}`, true)
        ? current.parent.insertBefore(document.createTextNode(''), next)
        : !current.claim
          ? insert(current, document.createTextNode(''))
          : mismatch(current, 'text slot')
  claimMarker(current, `t:${id}`, true)
  effect(() => {
    text.data = scalar(read())
  })
  sync(context, current)
}
export const _$claimRawText = (context: ClaimContext, id: string, read: () => unknown[]) => {
  if (
    context.claim &&
    (context.parent.childNodes.length > 1 || (context.next && context.next.nodeType !== 3))
  )
    mismatch(scoped(context, id), 'raw text')
  context.next = context.end
  effect(() => {
    const text = read().map(scalar).join('')
    if (context.parent.textContent !== text) context.parent.textContent = text
  })
}
// An async component dispatches from its own owner before ready receives the rejection.
type ClaimErrorState = RootState & { reported?: Set<unknown> }

type SuspenseClaimContext = ClaimContext & {
  trackSuspense?: (work: Promise<void>) => void
}

const trackClaimWork = (context: SuspenseClaimContext, work: Promise<void>) => {
  if (context.trackSuspense) context.trackSuspense(work)
  else context.root.track(work)
}

const trackClaimPlan = (
  context: SuspenseClaimContext,
  owner: CompiledOwner,
  plan: Promise<ClaimPlan>,
  execute: (plan: ClaimPlan) => void,
  capture?: (error: unknown) => void,
) => {
  const cancelled = new Promise<void>(resolve => {
    const active = runWithOwner(owner, () => {
      onOwnerCleanup(resolve)
      return true
    })
    if (!active) resolve()
  })
  const handleError = (error: unknown) => {
    if (!capture) throw error
    try {
      capture(error)
    } catch (uncaught) {
      const root: ClaimErrorState = context.root
      if (!context.trackSuspense || !isOwnerDeactivated(owner)) {
        ;(root.reported ??= new Set()).add(uncaught)
      }
      throw uncaught
    }
  }
  const work = Promise.resolve(plan).then(
    value =>
      runWithOwner(owner, () =>
        withComponentErrorScope(() => {
          try {
            execute(value)
          } catch (error) {
            handleError(error)
          }
        }),
      ),
    error => runWithOwner(owner, () => handleError(error)),
  )
  trackClaimWork(context, Promise.race([work, cancelled]))
}

export const _$claimFragment = (
  context: ClaimContext,
  id: string,
  children: ClaimPlan,
  read: () => FragmentRef | null | undefined,
) => {
  const range = openRange(context, id)
  children(range.context)
  finish(range.context)

  const parent = getCurrentOwner()!
  let binding: CompiledOwner | undefined
  let disposed = false
  onOwnerCleanup(() => {
    disposed = true
    if (binding) disposeOwner(binding)
  })
  // A later sibling can still fail its claim. Publish only after the root succeeds.
  const publish = () => {
    if (disposed) return
    let previous: FragmentRef | null | undefined
    runWithOwner(parent, () =>
      effect(() => {
        const ref = read()
        if (ref === previous) return
        untrack(() => {
          if (binding) disposeOwner(binding)
          binding =
            ref == null
              ? undefined
              : own(parent, () => bindFragmentRef(ref, range.start, range.end))
          previous = ref
        })
      }),
    )
  }
  if (context.root.committed) publish()
  else context.root.after.push(publish)
}

export const _$claimComponent = (
  context: ClaimContext,
  id: string,
  component: ClaimComponent,
  read: () => Props | null,
  children: ClaimPlan | null,
) => {
  const range = openRange(context, id)
  const parent = getCurrentOwner()!
  own(parent, () => {
    const snapshot = computed(() => ({ ...read(), ...(children ? { children } : {}) }))
    const props = createCompiledProps(untrack(() => snapshot.get()))
    const binding = runWithOwner(parent, () => effect(() => props.update(snapshot.get())))!
    onOwnerCleanup(binding.dispose)
    onOwnerCleanup(props.dispose)
    const owner = getCurrentOwner()!
    inheritActionPath(owner, ['component', id])
    let mounted = false
    installClaimBoundary(owner, () => mounted && getCurrentOwner() !== owner)
    onOwnerCleanup(() => pendingUpdates.delete(owner))
    const capture = (error: unknown) => {
      if (!withComponentErrorScope(() => captureClaimError(error, owner))) throw error
      range.context.next = range.context.end
    }
    let plan: ClaimPlan | Promise<ClaimPlan>
    try {
      plan = component(props.props)
    } catch (error) {
      capture(error)
      return
    }
    const execute = (plan: ClaimPlan) => {
      runWithOwner(owner, () => {
        runOwnerLifecycle(owner, 'beforeMount')
        try {
          // Suspense may have parked this range while setup was pending.
          range.context.parent = range.start.parentNode!
          own(owner, () => plan(range.context))
          finish(range.context)
          commitFragment(range.end)
        } catch (error) {
          capture(error)
        }
        mounted = true
        runOwnerLifecycle(owner, 'mounted')
      })
    }
    if (typeof plan === 'function') execute(plan)
    else trackClaimPlan(range.context, owner, plan, execute, capture)
  })
}
export const _$claimSlot = (
  context: ClaimContext,
  id: string,
  read: () => ClaimPlan | null | undefined,
) => {
  const range = openRange(context, id)
  const parent = getCurrentOwner()
  let owner: CompiledOwner | undefined
  let previous: ClaimPlan | null | undefined
  let initial = true
  effect(() => {
    const plan = read()
    if (!initial && plan === previous) return
    if (owner !== undefined) disposeOwner(owner)
    if (!initial) removeRange(range, false)
    const child = {
      ...range.context,
      parent: range.start.parentNode!,
      next: range.start.nextSibling,
      claim: initial && context.claim,
    }
    owner = own(parent, () =>
      untrack(() => {
        plan?.(child)
        finish(child)
      }),
    )
    if (!initial) commitFragment(range.end)
    previous = plan
    initial = false
  })
  onOwnerCleanup(() => {
    if (owner !== undefined) disposeOwner(owner)
  })
}
const findStreamingSuspenseFallback = (outer: Range): string | null => {
  if (!outer.context.claim) return null
  const contentStart = outer.start.nextSibling
  if (!contentStart || contentStart === outer.end || contentStart.nodeType !== 8) return null
  if ((contentStart as Comment).data !== marker('b:content')) return null
  const first = contentStart.nextSibling
  if (!first || first === outer.end || first.nodeType !== 8) return null
  const data = (first as Comment).data
  return data.startsWith('r:s:') ? data.slice(4) : null
}
const removeClientRenderTemplates = (outer: Range, boundary: string) => {
  const scopes = new Set<ParentNode>()
  const rootNode = outer.start.getRootNode?.()
  if (rootNode && 'querySelectorAll' in rootNode) scopes.add(rootNode as ParentNode)
  const ownerDoc = outer.start.ownerDocument
  if (ownerDoc) scopes.add(ownerDoc)
  for (const scope of scopes) {
    for (const el of Array.from(scope.querySelectorAll('template[data-rue-client-render]'))) {
      if (el.getAttribute('data-rue-client-render') === boundary) {
        outer.context.root.skipped.set(el, el.nextSibling)
        el.remove()
      }
    }
  }
}
export const _$claimSuspense = (
  context: ClaimContext,
  id: string,
  read: () => Props,
  children: ClaimPlan,
) => {
  const outer = openRange(context, id)
  const props = read() ?? {}
  const fallbackBoundary = findStreamingSuspenseFallback(outer)
  const claim = context.claim && fallbackBoundary === null
  if (fallbackBoundary !== null) {
    removeClientRenderTemplates(outer, fallbackBoundary)
    removeRange(outer, false)
  }

  const owner = getCurrentOwner()!
  let content: OwnedRange | undefined
  let fallback: OwnedRange | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let resolved = false
  let cycle: { count: number } | undefined
  let waiter: { resolve(): void; reject(error: unknown): void } | undefined
  let deactivated = isOwnerDeactivated(owner)
  // The cached boundary still owns its dependencies. Only its visible cycle
  // participates in the parent boundary or root's readiness.
  const trackVisibleCycle = () => {
    if (!cycle || waiter || deactivated) return
    const settlement = new Promise<void>((resolve, reject) => {
      waiter = { resolve, reject }
    })
    if (props.suspensible) trackClaimWork(context, settlement)
    else context.root.track(settlement)
  }
  registerOwnerLifecycle('deactivated', () => {
    deactivated = true
    waiter?.resolve()
    waiter = undefined
  })
  registerOwnerLifecycle('activated', () => {
    deactivated = false
    trackVisibleCycle()
  })

  const clearTimer = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const rejectCycle = (error: unknown) => {
    if (!cycle) return
    const visible = waiter
    waiter = undefined
    cycle = undefined
    clearTimer()
    try {
      if (fallback) disposeContent(fallback)
      fallback = undefined
      props.onReject?.(error)
    } catch (callbackError) {
      if (visible) visible.reject(callbackError)
      else captureClaimError(callbackError, owner)
      return
    }
    visible?.reject(error)
  }
  const showFallback = () => {
    if (!content || disposed || !cycle || fallback) return
    moveContent(content, outer.start.ownerDocument.createDocumentFragment(), null)
    fallback = runWithOwner(owner, () =>
      mountContent(
        outer,
        child => {
          installActionStateEnvironment(getCurrentOwner()!, { scope: '' })
          props.fallback?.(child)
        },
        false,
      ),
    )
    props.onFallback?.()
  }
  const scheduleFallback = () => {
    if (!resolved && claim) return
    const timeout = resolved ? Number(props.timeout ?? 0) : 0
    if (timeout > 0)
      timer = setTimeout(() => {
        try {
          showFallback()
        } catch (error) {
          rejectCycle(error)
        }
      }, timeout)
    else showFallback()
  }
  const trackSuspense = (work: Promise<void>) => {
    const first = !cycle
    if (!cycle) {
      cycle = { count: 0 }
      trackVisibleCycle()
    }
    const active = cycle!
    active.count++
    void work
      .then(() => {
        if (active !== cycle || --active.count) return
        clearTimer()
        if (fallback) {
          disposeContent(fallback)
          fallback = undefined
          moveContent(content!, outer.end.parentNode!, outer.end)
        }
        resolved = true
        const visible = waiter
        waiter = undefined
        cycle = undefined
        try {
          props.onResolve?.()
          visible?.resolve()
        } catch (error) {
          if (visible) visible.reject(error)
          else captureClaimError(error, owner)
        }
      })
      .catch(error => {
        if (active === cycle) rejectCycle(error)
      })
    if (first) {
      props.onPending?.()
      // Finish the current render before moving the range out of its parent.
      if (content)
        void Promise.resolve()
          .then(() => {
            if (active === cycle) scheduleFallback()
          })
          .catch(rejectCycle)
    }
  }

  onOwnerCleanup(() => {
    disposed = true
    clearTimer()
    waiter?.resolve()
    waiter = undefined
    cycle = undefined
    if (fallback) disposeOwner(fallback.owner)
    if (content) disposeOwner(content.owner)
  })
  content = mountContent(
    outer,
    child => {
      children(Object.assign(child, { trackSuspense }))
    },
    claim,
  )
  if (disposed) return
  if (cycle) scheduleFallback()
  else {
    resolved = true
    props.onResolve?.()
  }
}
export const _$claimTransitionGroup = (
  context: ClaimContext,
  id: string,
  read: () => Props,
  children: ClaimPlan,
) => {
  const props = read() ?? {}
  let scope: Node
  let boundary: Range | undefined
  if (props.tag)
    _$claimElement(
      context,
      id,
      props.tag,
      () => ({}),
      child => {
        scope = child.parent
        children(child)
      },
    )
  else {
    boundary = openRange(context, id)
    scope = boundary.context.parent
    children(boundary.context)
    finish(boundary.context)
  }
  const snapshots = new Set<Element>()
  const phases = new Set<ActiveTransition>()
  const elements = () => {
    const result: HTMLElement[] = []
    let node = boundary ? boundary.start.nextSibling : scope.firstChild
    while (node && node !== boundary?.end) {
      if (node.nodeType === 1 && !snapshots.has(node as Element)) result.push(node as HTMLElement)
      node = node.nextSibling
    }
    return result
  }
  let previous = new Set(elements())
  const observer = new MutationObserver(() => {
    const props = read() ?? {}
    const current = new Set(elements())
    for (const element of current)
      if (!previous.has(element)) phases.add(runTransitionPhase(element, props, 'enter', () => {}))
    for (const element of previous)
      if (!current.has(element)) {
        const snapshot = element.cloneNode(true) as HTMLElement
        snapshots.add(snapshot)
        scope.insertBefore(snapshot, boundary?.end ?? null)
        phases.add(
          runTransitionPhase(snapshot, props, 'leave', () => {
            snapshots.delete(snapshot)
            snapshot.remove()
          }),
        )
      }
    previous = current
  })
  observer.observe(scope!, { childList: true })
  onOwnerCleanup(() => {
    observer.disconnect()
    for (const phase of phases) phase.cancel()
    for (const snapshot of snapshots) snapshot.remove()
    phases.clear()
    snapshots.clear()
  })
}
export const hydrateRoot = (
  container: Element,
  component: ClaimComponent,
  options: HydrateRootOptions = {},
): ClaimRootHandle => startRoot(container, component, options, true)

export const mountClaimRoot = (
  container: Element,
  component: ClaimComponent,
  options: HydrateRootOptions = {},
): ClaimRootHandle => startRoot(container, component, options, false)

export const hydrateRange = (
  start: Comment,
  end: Comment,
  component: ClaimComponent,
  options: HydrateRootOptions = {},
): ClaimRootHandle => {
  if (!start.parentElement || start.parentNode !== end.parentNode)
    throw new Error('Rue hydration range must have one element parent')
  return startRoot(start.parentElement, component, options, true, { start, end })
}

/** Claims a server-only slot without interpreting its values or rebuilding interactive components. */
const hasSameServerNodeShape = (actual: Node, expected: Node): boolean => {
  if (actual.nodeType !== expected.nodeType) return false
  if (actual.nodeType === 1)
    return (
      (actual as Element).localName === (expected as Element).localName &&
      (actual as Element).namespaceURI === (expected as Element).namespaceURI
    )
  return actual.nodeValue === expected.nodeValue
}

export const claimServerHTML =
  (html: string): ClaimPlan =>
  context => {
    const template = document.createElement('template')
    const parent = context.parent as Element
    const isSvg = parent.namespaceURI === svgNamespace && parent.localName !== 'foreignObject'
    template.innerHTML = isSvg ? `<svg>${html}</svg>` : html
    const nodes = isSvg
      ? Array.from(template.content.firstChild?.childNodes ?? [])
      : Array.from(template.content.childNodes)
    for (const expected of nodes) {
      if (!context.claim) insert(context, expected)
      else {
        const actual = advanceSkipped(context)
        if (!actual || actual === context.end || !hasSameServerNodeShape(actual, expected))
          mismatch(context, 'compiled server slot')
        context.next = actual!.nextSibling
      }
    }
    finish(context)
  }

const startRoot = (
  container: Element,
  component: ClaimComponent,
  options: HydrateRootOptions,
  claim: boolean,
  bounds?: { start: Comment; end: Comment },
): ClaimRootHandle => {
  const owner =
    options.parentOwner === undefined
      ? createOwner()
      : runWithOwner(options.parentOwner, createOwner)!
  if (options.actionState) installActionStateEnvironment(owner, options.actionState)
  const props = createCompiledProps(options.props ?? {})
  const root: ClaimErrorState = {
    ready: Promise.resolve(),
    track: () => {},
    committed: false,
    after: [],
    pending: [],
    ends: new WeakMap(),
    skipped: new WeakMap(),
    implicitTbodies: new WeakSet(),
  }
  installClaimBoundary(owner, () => root.committed && getCurrentOwner() !== owner)
  const context: ClaimContext = {
    parent: container,
    next: bounds ? bounds.start.nextSibling : container.firstChild,
    end: bounds?.end ?? null,
    path: 'root',
    claim,
    root,
  }
  let disposed = false
  runWithOwner(owner, () => {
    provideAppTarget(container)
    onOwnerCleanup(() => {
      disposed = true
      pendingUpdates.delete(owner)
      props.dispose()
    })
  })
  const execute = (plan: ClaimPlan) => {
    if (disposed) return
    runWithOwner(owner, () => {
      runOwnerLifecycle(owner, 'beforeMount')
      own(owner, () => plan(context))
      finish(context)
    })
  }
  const commit = () => {
    if (disposed) return
    root.committed = true
    runWithOwner(owner, () => {
      for (const run of root.after.splice(0)) run()
      runOwnerLifecycle(owner, 'mounted')
    })
  }
  const fail = (error: unknown): void => {
    if (disposed) return
    const captured =
      !root.reported?.has(error) && withComponentErrorScope(() => captureClaimError(error, owner))
    root.reported?.clear()
    disposed = true
    try {
      disposeOwner(owner)
    } catch (cleanupError) {
      if (captured) throw cleanupError
    }
    if (!captured) {
      options.onMismatch?.(String(error), container)
      throw error
    }
  }
  root.track = promise => {
    if (!root.committed) root.pending.push(promise)
    else root.ready = Promise.all([root.ready, promise.catch(fail)]).then(() => undefined)
    // Errors remain observable through ready/onMismatch even before a consumer awaits ready.
    void promise.catch(() => {})
    void root.ready.catch(() => {})
  }
  try {
    const plan = runWithOwner(owner, () => component(props.props))!
    if (typeof plan === 'function') execute(plan)
    else trackClaimPlan(context, owner, plan, execute)
    if (root.pending.length) {
      root.ready = (async () => {
        let offset = 0
        while (offset < root.pending.length) {
          const pending = root.pending.slice(offset)
          offset = root.pending.length
          await Promise.all(pending)
        }
        root.pending.length = 0
        commit()
      })().catch(fail)
      void root.ready.catch(() => {})
    } else {
      commit()
    }
  } catch (error) {
    fail(error)
  }
  return {
    get disposed() {
      return disposed
    },
    owner,
    get ready() {
      return root.ready
    },
    updateProps(nextProps) {
      if (disposed) throw new Error('Rue cannot update an unmounted root')
      runWithOwner(owner, () => props.update(nextProps))
    },
    unmount(removeDOM = true) {
      if (disposed) return
      disposed = true
      try {
        disposeOwner(owner)
      } finally {
        if (removeDOM) {
          if (bounds) {
            let node = bounds.start.nextSibling
            while (node && node !== bounds.end) {
              const next = node.nextSibling
              node.remove()
              node = next
            }
          } else container.replaceChildren()
        }
      }
    },
  }
}

export const _$claimIgnoreLifecycle = (..._args: unknown[]): void => {}

/** Explicit document error UI. This is never invoked as a hydration mismatch recovery. */
export async function mountDocumentRoot(
  component: ClaimComponent,
  options: HydrateRootOptions & { signal?: AbortSignal } = {},
): Promise<ClaimRootHandle> {
  const stage = document.createElement('div')
  const root = mountClaimRoot(stage, component, options)
  try {
    await root.ready
    if (options.signal?.aborted) {
      root.unmount()
      return root
    }
    const html = stage.querySelector(':scope > html')
    if (!html || stage.children.length !== 1)
      throw new Error('Rue document factory must emit one html element')
    document.replaceChild(html, document.documentElement)
    return root
  } catch (error) {
    root.unmount()
    throw error
  }
}
