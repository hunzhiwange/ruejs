import { runTransitionPhase, type ActiveTransition } from './builtins/transition-phase'
import {
  disposeOwner,
  renderEffect as effect,
  getCurrentOwner,
  onOwnerCleanup,
  runWithOwner,
  untrack,
  runOwnerLifecycleTree,
} from '../runtime-core/compiled'
import {
  type Props,
  type ClaimPlan,
  type ClaimContext,
  openRange,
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
  let previous: unknown = Symbol()
  let phase: ActiveTransition | undefined
  let generation = 0
  const leaving = new Set<OwnedRange>()
  const owner = getCurrentOwner()!
  effect(() => {
    const props = read() ?? {}
    const selection = choose ? !!choose() : true
    const key = props.childKey ?? selection
    if (Object.is(previous, key)) return
    const initial = !current
    previous = key
    const token = ++generation
    phase?.cancel()
    const old = current
    const enter = () => {
      if (token !== generation) return
      runWithOwner(owner, () => {
        current = mountContent(outer, selection ? children : alternate!, initial)
        const element = firstElement(current)
        if (element && (!initial || props.appear))
          phase = runTransitionPhase(element, props, initial ? 'appear' : 'enter', () => {})
      })
    }
    const leave = (done: () => void) => {
      if (!old) {
        done()
        return
      }
      leaving.add(old)
      const element = firstElement(old)
      const finish = () => {
        if (leaving.delete(old)) disposeContent(old)
        done()
      }
      if (element) phase = runTransitionPhase(element, props, 'leave', finish)
      else finish()
    }
    untrack(() => {
      if (old && props.mode === 'out-in') leave(enter)
      else {
        enter()
        if (old) leave(() => {})
      }
    })
  })
  onOwnerCleanup(() => {
    generation++
    phase?.cancel()
    if (current) disposeOwner(current.owner)
    for (const content of leaving) disposeContent(content)
    leaving.clear()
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
  const parking = document.createDocumentFragment()
  const cache = new Map<unknown, OwnedRange>()
  let active: OwnedRange | undefined
  let previous: unknown = Symbol()
  effect(() => {
    const props = read() ?? {},
      selected = choose ? !!choose() : true
    const key = props.cacheKey ?? selected
    const cacheable =
      matchesCache(props.include, props.cacheName) &&
      (props.exclude == null || !matchesCache(props.exclude, props.cacheName)) &&
      Number(props.max ?? Infinity) > 0
    untrack(() => {
      if (!Object.is(key, previous)) {
        const initial = !active
        if (active) {
          runOwnerLifecycleTree(active.owner, 'deactivated')
          if (cache.has(previous)) moveContent(active, parking, null)
          else disposeContent(active)
        }
        active = cache.get(key)
        if (active) moveContent(active, outer.end.parentNode!, outer.end)
        else active = mountContent(outer, selected ? children : alternate!, initial)
        previous = key
        runOwnerLifecycleTree(active.owner, 'activated')
      }
      cache.delete(key)
      if (active && cacheable) cache.set(key, active)
      while (cache.size > Math.max(0, Number(props.max ?? Infinity))) {
        const oldest = cache.keys().next().value,
          content = cache.get(oldest)!
        cache.delete(oldest)
        if (content !== active) disposeContent(content)
      }
    })
  })
  onOwnerCleanup(() => {
    if (active) {
      runOwnerLifecycleTree(active.owner, 'deactivated')
      disposeOwner(active.owner)
    }
    for (const content of cache.values()) {
      disposeOwner(content.owner)
      if (content !== active) removeRange(content.range)
    }
    cache.clear()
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
  let disposed = false
  const move = () => {
    const props = read() ?? {}
    const target = props.disabled
      ? outer.end.parentNode
      : typeof props.to === 'string'
        ? document.querySelector(props.to)
        : props.to
    if (!target) throw new Error(`Rue teleport target missing at ${outer.context.path}`)
    moveContent(content, target, props.disabled ? outer.end : null)
  }
  const activate = () => {
    if (!disposed) runWithOwner(owner, () => effect(move))
  }
  if (context.claim && !context.root.committed) context.root.after.push(activate)
  else activate()
  onOwnerCleanup(() => {
    disposed = true
    disposeOwner(content.owner)
    if (context.root.committed) removeRange(content.range)
  })
}
/** Root entry accepts exactly a compiled component factory. Setup runs inside its owner. */
