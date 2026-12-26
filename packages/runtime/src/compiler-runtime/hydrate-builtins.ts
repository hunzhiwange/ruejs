import { runTransitionPhase, type ActiveTransition } from './builtins/transition-phase'
import {
  disposeOwner,
  renderEffect as effect,
  getCurrentOwner,
  isOwnerDeactivated,
  onOwnerCleanup,
  registerOwnerLifecycle,
  setOwnerActivationBoundary,
  runWithOwner,
  untrack,
  runOwnerLifecycleTree,
} from '../runtime-core/compiled'
import {
  type Props,
  type ClaimPlan,
  type ClaimContext,
  openRange,
  own,
  removeRange,
  type OwnedRange,
  mountContent,
  disposeContent,
  moveContent,
} from './hydrate-range'

const firstElement = (content: OwnedRange): HTMLElement | undefined => {
  let node: Node | null = content.range.start.nextSibling
  while (node && node !== content.range.end) {
    if (node.nodeType === 1) return node as HTMLElement
    node = node.nextSibling
  }
  return undefined
}
export const _$claimTransition = (
  context: ClaimContext,
  id: string,
  read: () => Props,
  children: ClaimPlan,
  choose?: () => unknown,
  alternate?: ClaimPlan,
) => {
  const outer = openRange(context, id)
  let current: OwnedRange | undefined
  const initialKey = Symbol()
  let previous: unknown = initialKey
  let cancelPrevious: (() => void) | undefined
  const owner = getCurrentOwner()!
  onOwnerCleanup(() => {
    cancelPrevious?.()
    if (current) disposeOwner(current.owner)
  })
  effect(() => {
    const props = read() ?? {}
    const selection = choose ? !!choose() : true
    const key = props.childKey ?? selection
    if (Object.is(previous, key)) return
    const initial = previous === initialKey
    previous = key
    untrack(() => {
      cancelPrevious?.()
      let outgoing = current
      current = undefined
      let active = true
      let entering: ActiveTransition | undefined
      let leaving: ActiveTransition | undefined
      const release = () => {
        const content = outgoing
        outgoing = undefined
        if (content) disposeContent(content)
      }
      cancelPrevious = () => {
        active = false
        entering?.cancel()
        leaving?.cancel()
        release()
      }
      const enter = (done?: () => void) => {
        if (!active) return
        runWithOwner(owner, () => {
          const content = mountContent(outer, selection ? children : alternate!, initial)
          if (!active) {
            disposeContent(content)
            return
          }
          current = content
          const element = firstElement(content)
          if (element && (!initial || props.appear)) {
            entering = runTransitionPhase(element, props, initial ? 'appear' : 'enter', () => {
              if (active) done?.()
            })
            if (!active) entering.cancel()
          } else done?.()
        })
      }
      const leave = (done?: () => void) => {
        if (!active) return
        const element = outgoing && firstElement(outgoing)
        const finish = () => {
          if (!active) return
          leaving = undefined
          release()
          done?.()
        }
        if (element) {
          const phase = runTransitionPhase(element, props, 'leave', finish)
          if (!active) phase.cancel()
          else if (outgoing) leaving = phase
        } else finish()
      }
      if (props.mode === 'out-in') leave(enter)
      else if (props.mode === 'in-out') enter(leave)
      else {
        enter()
        leave()
      }
    })
  })
}
const matchesCache = (pattern: unknown, name: string | undefined): boolean => {
  if (pattern == null) return true
  if (name == null) return false
  if (Array.isArray(pattern)) return pattern.some(p => matchesCache(p, name))
  if (pattern instanceof RegExp) {
    pattern.lastIndex = 0
    return pattern.test(name)
  }
  return String(pattern)
    .split(',')
    .map(s => s.trim())
    .includes(name)
}
export const _$claimKeepAlive = (
  context: ClaimContext,
  id: string,
  read: () => Props,
  children: ClaimPlan,
  choose?: () => unknown,
  alternate?: ClaimPlan,
) => {
  const outer = openRange(context, id)
  own(getCurrentOwner(), () => {
    const owner = getCurrentOwner()!
    const parking = document.createDocumentFragment()
    const cache = new Map<unknown, { content: OwnedRange; name?: string }>()
    let active: OwnedRange | undefined
    let previous: unknown = Symbol()
    let deactivated = isOwnerDeactivated(owner)
    setOwnerActivationBoundary(owner, {
      getActiveChildren: () => (active ? [active.owner] : []),
      isChildDeactivated: child => {
        for (const { content } of cache.values()) {
          if (content !== active && content.owner === child) return true
        }
        return false
      },
      isDeactivated: () => deactivated,
    })
    registerOwnerLifecycle('deactivated', () => {
      deactivated = true
    })
    registerOwnerLifecycle('activated', () => {
      deactivated = false
    })
    registerOwnerLifecycle('beforeUnmount', () => {
      if (active && !deactivated) runOwnerLifecycleTree(active.owner, 'deactivated')
    })
    effect(() => {
      const props = read() ?? {}
      const selected = choose ? !!choose() : true
      const key = props.cacheKey ?? selected
      const limit = Math.max(0, Number(props.max ?? Infinity))
      const cacheable = (name?: string) =>
        limit > 0 &&
        matchesCache(props.include, name) &&
        (props.exclude == null || !matchesCache(props.exclude, name))
      untrack(() => {
        for (const [cachedKey, entry] of cache) {
          if (!cacheable(entry.name)) {
            cache.delete(cachedKey)
            if (entry.content !== active) disposeContent(entry.content)
          }
        }
        if (!Object.is(key, previous)) {
          const initial = !active
          if (active) {
            if (!deactivated) runOwnerLifecycleTree(active.owner, 'deactivated')
            if (cache.has(previous)) moveContent(active, parking, null)
            else disposeContent(active)
          }
          active = cache.get(key)?.content
          if (active) moveContent(active, outer.end.parentNode!, outer.end)
          else active = mountContent(outer, selected ? children : alternate!, initial)
          previous = key
          if (!deactivated) runOwnerLifecycleTree(active.owner, 'activated')
        }
        cache.delete(key)
        if (active && cacheable(props.cacheName))
          cache.set(key, { content: active, name: props.cacheName })
        while (cache.size > limit) {
          const oldest = cache.keys().next().value
          const { content } = cache.get(oldest)!
          cache.delete(oldest)
          if (content !== active) disposeContent(content)
        }
      })
    })
    onOwnerCleanup(() => {
      for (const { content } of cache.values()) {
        if (content !== active) removeRange(content.range)
      }
      cache.clear()
    })
  })
}
export const _$claimTeleport = (
  context: ClaimContext,
  id: string,
  read: () => Props,
  children: ClaimPlan,
) => {
  const outer = openRange(context, id)
  const content = mountContent(outer, children, true)
  const owner = getCurrentOwner()!
  const parking = document.createDocumentFragment()
  let disposed = false
  let generation = 0
  let deactivated = isOwnerDeactivated(owner)
  let lastProps: Props | undefined
  const park = () => {
    if (content.range.start.parentNode !== parking) moveContent(content, parking, null)
  }
  const schedule = (props: Props) => {
    const token = ++generation
    if (deactivated) {
      park()
      return
    }
    const move = () => {
      if (token !== generation) return
      const target = props.disabled
        ? outer.end.parentNode
        : typeof props.to === 'string'
          ? document.querySelector(props.to)
          : props.to
      if (target) moveContent(content, target, props.disabled ? outer.end : null)
      else if (props.defer) park()
      else throw new Error(`Rue teleport target missing at ${outer.context.path}`)
    }
    if (props.defer) queueMicrotask(move)
    else move()
  }
  registerOwnerLifecycle('deactivated', () => {
    deactivated = true
    generation++
    park()
  })
  registerOwnerLifecycle('activated', () => {
    if (!deactivated) return
    deactivated = false
    if (lastProps) schedule(lastProps)
  })
  const activate = () => {
    if (!disposed)
      runWithOwner(owner, () =>
        effect(() => {
          lastProps = read() ?? {}
          schedule(lastProps)
        }),
      )
  }
  if (context.claim && !context.root.committed) context.root.after.push(activate)
  else activate()
  onOwnerCleanup(() => {
    disposed = true
    generation++
    disposeOwner(content.owner)
    if (context.root.committed) removeRange(content.range)
  })
}
/** Root entry accepts exactly a compiled component factory. Setup runs inside its owner. */
