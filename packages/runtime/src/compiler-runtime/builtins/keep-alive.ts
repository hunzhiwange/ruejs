import { commitFragment } from '../fragment-updates'
import { _$compiledRoot, type BlockRecord } from '../block'
import {
  collectMountedComponentIdentity,
  renderEffect as effect,
  getCurrentOwner,
  isOwnerDeactivated,
  onOwnerCleanup,
  registerOwnerLifecycle,
  runOwnerLifecycleTree,
  setOwnerActivationBoundary,
  untrack,
  type MountedComponentIdentity,
} from '../../runtime-core/compiled'
import { appendChild, createComment, createDocumentFragment } from '../dom.browser'
import { moveCompiledBlock } from '../mount'
import type { CompiledBlock } from '../types'
import { mountSlot, targetBefore, type BuiltinProps } from './shared'

export interface CompiledKeepAliveProps extends BuiltinProps {
  cacheKey?: unknown
  cacheName?: string
  include?: string | RegExp | Array<string | RegExp>
  exclude?: string | RegExp | Array<string | RegExp>
  max?: number | string
}

const matchesKeepAlive = (
  pattern: CompiledKeepAliveProps['include'],
  names: readonly string[],
): boolean => {
  if (pattern == null) return true
  if (names.length === 0) return false
  if (Array.isArray(pattern)) return pattern.some(entry => matchesKeepAlive(entry, names))
  if (pattern instanceof RegExp) {
    return names.some(name => {
      pattern.lastIndex = 0
      return pattern.test(name)
    })
  }
  const entries = pattern.split(',').map(entry => entry.trim())
  return names.some(name => entries.includes(name))
}

const collectKeepAliveNames = (
  props: CompiledKeepAliveProps,
  identity?: MountedComponentIdentity,
): string[] => {
  const names: string[] = []
  const add = (value: unknown) => {
    if (typeof value === 'string' && value.length > 0 && !names.includes(value)) {
      names.push(value)
    }
  }
  if (props.cacheName !== 'Component') add(props.cacheName)
  if (typeof props.cacheKey === 'string') add(props.cacheKey)
  add(identity?.name)
  add(identity?.key)
  return names
}

type KeepAliveCacheEntry = {
  block: CompiledBlock
  names: readonly string[]
  identity?: MountedComponentIdentity
}

const isCacheable = (props: CompiledKeepAliveProps, names: readonly string[]): boolean =>
  matchesKeepAlive(props.include, names) &&
  (props.exclude == null || !matchesKeepAlive(props.exclude, names)) &&
  Number(props.max ?? Infinity) > 0

let keepAliveMountDepth = 0

export const _$keepAlive = (readProps: () => CompiledKeepAliveProps): BlockRecord =>
  _$compiledRoot(parent => {
    if (!parent) throw new Error('[rue] KeepAlive requires a parent')
    const owner = getCurrentOwner()!
    const start = createComment('rue:keep-alive:start')
    const anchor = createComment('rue:keep-alive:end')
    appendChild(parent, start)
    appendChild(parent, anchor)
    const cache = new Map<unknown, KeepAliveCacheEntry>()
    const parking = createDocumentFragment(parent)
    let active: CompiledBlock | undefined
    let activeKey: unknown
    let activeIdentity: MountedComponentIdentity | undefined
    let initialized = false
    let hostDeactivated = isOwnerDeactivated(owner)
    setOwnerActivationBoundary(owner, {
      getActiveChildren: () => (active ? [active.owner] : []),
      isChildDeactivated: child => {
        for (const entry of cache.values()) {
          if (entry.block !== active && entry.block.owner === child) return true
        }
        return false
      },
      isDeactivated: () => hostDeactivated,
    })
    registerOwnerLifecycle('deactivated', () => {
      hostDeactivated = true
    })
    registerOwnerLifecycle('activated', () => {
      hostDeactivated = false
    })
    registerOwnerLifecycle('beforeUnmount', () => {
      if (active && !hostDeactivated) runOwnerLifecycleTree(active.owner, 'deactivated')
    })
    onOwnerCleanup(() => {
      active?.dispose()
      for (const entry of cache.values()) {
        if (entry.block !== active) entry.block.dispose()
      }
      cache.clear()
      active = undefined
      activeIdentity = undefined
    })
    effect(() => {
      const props = readProps()
      const key = props.cacheKey
      untrack(() => {
        for (const [cachedKey, entry] of cache) {
          if (!isCacheable(props, entry.names)) {
            cache.delete(cachedKey)
            if (entry.block !== active) entry.block.dispose()
          }
        }
        if (!initialized || !Object.is(key, activeKey)) {
          const previousActive = active
          const previousKey = activeKey
          const shouldDeactivatePrevious = previousActive != null && !hostDeactivated
          if (previousActive) {
            if (shouldDeactivatePrevious) {
              runOwnerLifecycleTree(previousActive.owner, 'deactivated')
            }
            moveCompiledBlock(previousActive, { parent: parking, before: null })
          }
          let next: CompiledBlock | undefined
          let nextIdentity: MountedComponentIdentity | undefined
          try {
            const cached = cache.get(key)
            if (cached) {
              next = cached.block
              nextIdentity = cached.identity
              moveCompiledBlock(next, targetBefore(anchor))
            } else {
              keepAliveMountDepth += 1
              try {
                const mounted = collectMountedComponentIdentity(() =>
                  mountSlot(props.children, targetBefore(anchor), owner),
                )
                next = mounted.value
                nextIdentity = mounted.identity
              } finally {
                keepAliveMountDepth -= 1
              }
            }
          } catch (error) {
            if (previousActive && anchor.parentNode) {
              moveCompiledBlock(previousActive, targetBefore(anchor))
              commitFragment(anchor)
              if (shouldDeactivatePrevious) {
                runOwnerLifecycleTree(previousActive.owner, 'activated')
              }
            } else {
              commitFragment(anchor)
            }
            throw error
          }
          if (previousActive && !cache.has(previousKey)) {
            previousActive.dispose()
          }
          active = next
          activeIdentity = nextIdentity
          commitFragment(anchor)
          activeKey = key
          initialized = true
          if (active && !hostDeactivated && keepAliveMountDepth === 0) {
            runOwnerLifecycleTree(active.owner, 'activated')
          }
        }
        const activeNames = collectKeepAliveNames(props, activeIdentity)
        cache.delete(key)
        if (active && isCacheable(props, activeNames)) {
          cache.set(key, { block: active, names: activeNames, identity: activeIdentity })
        }
        const limit = Math.max(0, Number(props.max ?? Infinity))
        while (cache.size > limit) {
          const oldest = cache.keys().next().value
          const entry = cache.get(oldest)!
          cache.delete(oldest)
          if (entry.block !== active) entry.block.dispose()
        }
      })
    })
    return [start, anchor]
  })
