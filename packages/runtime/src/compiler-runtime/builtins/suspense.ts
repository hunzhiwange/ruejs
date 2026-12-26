import { commitFragment, trackFragmentAnchor, untrackFragmentAnchor } from '../fragment-updates'
import { _$compiledRoot, type BlockRecord } from '../block'
import {
  dispatchComponentError,
  isSuspenseThenable,
  withComponentErrorScope,
} from '../component-errors'
import {
  createOwner,
  disposeOwner,
  renderEffect as effect,
  getCurrentOwner,
  getOwnerParent,
  onOwnerCleanup,
  untrack,
  runWithOwner,
  type CompiledOwner,
} from '../../runtime-core/compiled'
import { appendChild, createComment, createDocumentFragment } from '../dom.browser'
import { moveCompiledBlock } from '../mount'
import type { CompiledBlock } from '../types'
import type { BlockFactory } from '../block-factory'
import { mountSlot, targetBefore, type BuiltinProps } from './shared'
import {
  getCurrentSuspenseBoundary,
  withSuspenseBoundary,
  type SuspenseBoundary,
} from '../../components/suspenseContext'

const SUSPENSE_OWNER_BOUNDARIES_KEY = /* @__PURE__ */ Symbol.for(
  '@rue-js/runtime/suspense-owner-boundaries',
)
const RUE_SUSPENSE_REGISTER_DEFERRED_KEY = /* @__PURE__ */ Symbol.for(
  '@rue-js/runtime/suspense-register-deferred',
)

type InternalSuspenseBoundary = SuspenseBoundary & {
  [RUE_SUSPENSE_REGISTER_DEFERRED_KEY]: (thenable: PromiseLike<unknown>) => void
}

const getOwnerBoundaries = (): Map<CompiledOwner, InternalSuspenseBoundary> => {
  const holder = globalThis as Record<PropertyKey, unknown>
  let map = holder[SUSPENSE_OWNER_BOUNDARIES_KEY] as
    | Map<CompiledOwner, InternalSuspenseBoundary>
    | undefined
  if (!map) {
    map = new Map()
    holder[SUSPENSE_OWNER_BOUNDARIES_KEY] = map
  }
  return map
}

const findOwnerSuspenseBoundary = (
  owner: CompiledOwner | undefined,
): InternalSuspenseBoundary | null => {
  const registry = (globalThis as Record<PropertyKey, unknown>)[SUSPENSE_OWNER_BOUNDARIES_KEY] as
    | Map<CompiledOwner, InternalSuspenseBoundary>
    | undefined
  if (!registry || registry.size === 0) return null
  let cursor = owner
  while (cursor !== undefined) {
    const boundary = registry.get(cursor)
    if (boundary) return boundary
    cursor = getOwnerParent(cursor)
  }
  return null
}

const isStructuralComment = (node: Node): boolean =>
  node.nodeType === 8 &&
  node.nodeValue !== 'rue:component' &&
  node.nodeValue !== '/rue:component' &&
  node.nodeValue !== 'rue-async-component-anchor'

const collectStructuralAnchors = (block: CompiledBlock): Node[] => {
  const anchors: Node[] = []
  const visit = (node: Node) => {
    if (isStructuralComment(node)) {
      anchors.push(node)
      return
    }
    let child = node.firstChild
    while (child) {
      visit(child)
      child = child.nextSibling
    }
  }
  let cursor: Node | null = block.first
  while (cursor) {
    visit(cursor)
    if (cursor === block.last) break
    cursor = cursor.nextSibling
  }
  return anchors
}

export interface CompiledSuspenseProps extends BuiltinProps {
  fallback?: BlockFactory
  suspensible?: boolean
  timeout?: number
  onPending?: () => void
  onFallback?: () => void
  onResolve?: () => void
  onReject?: (error: unknown) => void
}

type CycleSettlement = {
  promise: Promise<void>
  resolve: () => void
  reject: (reason: unknown) => void
  settled: boolean
}

export const _$suspense = (readProps: () => CompiledSuspenseProps): BlockRecord =>
  _$compiledRoot(parent => {
    if (!parent) throw new Error('[rue] Suspense requires a parent')
    const owner = getCurrentOwner()!
    const ownerBoundaries = getOwnerBoundaries()
    const parentBoundary = getCurrentSuspenseBoundary() ?? findOwnerSuspenseBoundary(owner)
    const start = createComment('rue:suspense:start')
    const anchor = createComment('rue:suspense:end')
    appendChild(parent, start)
    appendChild(parent, anchor)
    const parking = createDocumentFragment(parent)

    let latestProps: CompiledSuspenseProps | undefined
    let contentBlock: CompiledBlock | undefined
    let contentScopeOwner: CompiledOwner | undefined
    let stagedBlock: CompiledBlock | undefined
    let stagedScopeOwner: CompiledOwner | undefined
    let fallbackBlock: CompiledBlock | undefined
    let fallbackFactory: BlockFactory | undefined

    let generation = 0
    let inPendingCycle = false
    let showingFallback = false
    let contentCommitted = false
    let mountingSlot = false
    let syncPending: Set<PromiseLike<unknown>> | undefined
    let retryOnSettlement = false
    const activePending = new Set<PromiseLike<unknown>>()
    let timer: ReturnType<typeof setTimeout> | undefined
    let deferredFallbackCleanup: (() => void) | undefined
    let cycleSettlement: CycleSettlement | undefined

    const cancelTimer = () => {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    }

    const cancelDeferredFallback = () => {
      const cleanup = deferredFallbackCleanup
      deferredFallbackCleanup = undefined
      cleanup?.()
    }

    const ensureCycleSettlement = (props: CompiledSuspenseProps) => {
      if (!props.suspensible || !parentBoundary) return
      if (cycleSettlement && !cycleSettlement.settled) return
      let resolve!: () => void
      let reject!: (reason: unknown) => void
      const promise = new Promise<void>((yes, no) => {
        resolve = yes
        reject = no
      })
      promise.catch(() => {})
      const settlement: CycleSettlement = {
        promise,
        resolve: () => {
          if (settlement.settled) return
          settlement.settled = true
          if (cycleSettlement === settlement) cycleSettlement = undefined
          resolve()
        },
        reject: reason => {
          if (settlement.settled) return
          settlement.settled = true
          if (cycleSettlement === settlement) cycleSettlement = undefined
          reject(reason)
        },
        settled: false,
      }
      cycleSettlement = settlement
      parentBoundary.register(promise)
    }

    const settleCycleResolve = () => {
      cycleSettlement?.resolve()
    }

    const settleCycleReject = (reason: unknown) => {
      cycleSettlement?.reject(reason)
    }

    const disposeScope = (scope: CompiledOwner | undefined) => {
      if (scope === undefined) return
      ownerBoundaries.delete(scope)
      disposeOwner(scope)
    }

    const disposeContent = () => {
      const previousBlock = contentBlock
      const previousScope = contentScopeOwner
      contentBlock = undefined
      contentScopeOwner = undefined
      contentCommitted = false
      if (previousScope !== undefined) ownerBoundaries.delete(previousScope)
      previousBlock?.dispose()
      disposeScope(previousScope)
    }

    const disposeStaged = () => {
      const previousBlock = stagedBlock
      const previousScope = stagedScopeOwner
      stagedBlock = undefined
      stagedScopeOwner = undefined
      if (previousScope !== undefined) ownerBoundaries.delete(previousScope)
      previousBlock?.dispose()
      disposeScope(previousScope)
    }

    const disposeFallback = () => {
      const previousFallback = fallbackBlock
      fallbackBlock = undefined
      fallbackFactory = undefined
      showingFallback = false
      previousFallback?.dispose()
    }

    const parkContent = () => {
      if (!contentBlock || !contentCommitted) return
      contentCommitted = false
      moveCompiledBlock(contentBlock, { parent: parking, before: null })
    }

    const commitContent = (props: CompiledSuspenseProps) => {
      cancelTimer()
      cancelDeferredFallback()
      inPendingCycle = false
      if (stagedBlock !== undefined) {
        const nextBlock = stagedBlock
        const nextScope = stagedScopeOwner
        stagedBlock = undefined
        stagedScopeOwner = undefined
        disposeContent()
        contentBlock = nextBlock
        contentScopeOwner = nextScope
        contentCommitted = false
      }
      disposeFallback()
      if (contentBlock && !contentCommitted) {
        moveCompiledBlock(contentBlock, targetBefore(anchor))
        contentCommitted = true
      }
      commitFragment(anchor)
      settleCycleResolve()
      props.onResolve?.()
    }

    const showFallback = (
      expectedGen: number,
      props: CompiledSuspenseProps,
      disposeOldContent: boolean,
    ) => {
      if (generation !== expectedGen) return
      cancelTimer()
      cancelDeferredFallback()
      if (disposeOldContent) {
        disposeContent()
      } else {
        parkContent()
      }
      if (showingFallback && fallbackFactory === props.fallback) {
        return
      }
      disposeFallback()
      showingFallback = true
      fallbackFactory = props.fallback
      fallbackBlock = mountSlot(props.fallback, targetBefore(anchor), owner)
      commitFragment(anchor)
      props.onFallback?.()
    }

    const scheduleFallback = (
      expectedGen: number,
      props: CompiledSuspenseProps,
      deferPark: boolean,
      disposeOldContent: boolean,
    ) => {
      if (showingFallback) return
      const hasVisibleContent = contentCommitted && contentBlock !== undefined
      const timeout = hasVisibleContent ? Math.max(0, Number(props.timeout ?? 0)) : 0
      if (timeout > 0) {
        cancelTimer()
        timer = setTimeout(
          () => showFallback(expectedGen, latestProps ?? props, disposeOldContent),
          timeout,
        )
        return
      }
      if (deferPark && hasVisibleContent && contentBlock) {
        const anchors = collectStructuralAnchors(contentBlock)
        if (anchors.length > 0) {
          cancelDeferredFallback()
          let flushed = false
          const flush = () => {
            if (flushed) return
            flushed = true
            cleanup()
            showFallback(expectedGen, latestProps ?? props, disposeOldContent)
          }
          const cleanup = () => {
            for (const anchorNode of anchors) untrackFragmentAnchor(anchorNode, flush)
            if (deferredFallbackCleanup === cleanup) deferredFallbackCleanup = undefined
          }
          deferredFallbackCleanup = cleanup
          for (const anchorNode of anchors) trackFragmentAnchor(anchorNode, flush)
          Promise.resolve().then(() => {
            if (!flushed && generation === expectedGen) flush()
          })
          return
        }
      }
      showFallback(expectedGen, props, disposeOldContent)
    }

    const handleRejection = (reason: unknown, props: CompiledSuspenseProps) => {
      cancelTimer()
      cancelDeferredFallback()
      generation++
      activePending.clear()
      inPendingCycle = false
      disposeStaged()
      if (showingFallback) {
        disposeFallback()
        commitFragment(anchor)
      }
      settleCycleReject(reason)
      if (props.onReject) {
        runWithOwner(owner, () => props.onReject!(reason))
      } else if (
        !withComponentErrorScope(() => dispatchComponentError(reason, owner, 'suspense'))
      ) {
        queueMicrotask(() => {
          throw reason
        })
      }
    }

    const trackPending = (
      thenable: PromiseLike<unknown>,
      expectedGen: number,
      props: CompiledSuspenseProps,
    ) => {
      if (activePending.has(thenable)) return
      activePending.add(thenable)
      Promise.resolve(thenable).then(
        () => {
          if (generation !== expectedGen) return
          activePending.delete(thenable)
          if (activePending.size > 0) return
          if (retryOnSettlement) {
            runWithOwner(owner, () => render(latestProps ?? props, true))
          } else {
            commitContent(latestProps ?? props)
          }
        },
        reason => {
          if (generation !== expectedGen) return
          activePending.delete(thenable)
          handleRejection(reason, latestProps ?? props)
        },
      )
    }

    const registerDependency = (thenable: PromiseLike<unknown>, deferPark: boolean) => {
      if (mountingSlot) {
        syncPending?.add(thenable)
        return
      }
      const props = latestProps
      if (!props) return
      if (activePending.has(thenable)) return
      if (!inPendingCycle) {
        inPendingCycle = true
        ensureCycleSettlement(props)
        props.onPending?.()
        scheduleFallback(generation, props, deferPark, false)
      }
      trackPending(thenable, generation, props)
    }

    const boundary: InternalSuspenseBoundary = {
      id: Symbol(),
      register: promise => registerDependency(promise, false),
      [RUE_SUSPENSE_REGISTER_DEFERRED_KEY]: promise => registerDependency(promise, true),
    }

    onOwnerCleanup(() => {
      generation++
      cancelTimer()
      cancelDeferredFallback()
      activePending.clear()
      inPendingCycle = false
      settleCycleResolve()
      disposeFallback()
      disposeStaged()
      disposeContent()
    })

    const render = (props: CompiledSuspenseProps, isRetry = false) => {
      latestProps = props
      const current = ++generation
      retryOnSettlement = false
      if (!isRetry) {
        cancelTimer()
        cancelDeferredFallback()
      }
      activePending.clear()
      disposeStaged()

      const nextStaging = createDocumentFragment(parent)
      const nextScope = runWithOwner(owner, () => createOwner())!
      ownerBoundaries.set(nextScope, boundary)
      runWithOwner(nextScope, () => onOwnerCleanup(() => ownerBoundaries.delete(nextScope)))

      const collected = new Set<PromiseLike<unknown>>()
      syncPending = collected
      mountingSlot = true
      let next: CompiledBlock | undefined
      try {
        next = withSuspenseBoundary(boundary, () =>
          mountSlot(props.children, { parent: nextStaging, before: null }, nextScope),
        )
      } catch (error) {
        mountingSlot = false
        syncPending = undefined
        next?.dispose()
        disposeScope(nextScope)
        if (!isSuspenseThenable(error)) throw error
        const alreadyPending = isRetry && inPendingCycle
        if (!alreadyPending) {
          inPendingCycle = true
          ensureCycleSettlement(props)
          props.onPending?.()
          scheduleFallback(current, props, false, true)
        } else if (!showingFallback && timer === undefined) {
          scheduleFallback(current, props, false, true)
        }
        retryOnSettlement = true
        const dependencies = collected.size > 0 ? [...collected, error] : [error]
        for (const dependency of dependencies) {
          trackPending(dependency, current, props)
        }
        return
      }
      mountingSlot = false
      syncPending = undefined

      if (collected.size > 0) {
        stagedBlock = next
        stagedScopeOwner = nextScope
        if (!contentCommitted) disposeContent()
        const alreadyPending = isRetry && inPendingCycle
        if (!alreadyPending) {
          inPendingCycle = true
          ensureCycleSettlement(props)
          props.onPending?.()
          scheduleFallback(current, props, false, true)
        } else if (!showingFallback && timer === undefined) {
          scheduleFallback(current, props, false, true)
        }
        for (const dependency of collected) {
          trackPending(dependency, current, props)
        }
        return
      }

      disposeContent()
      contentBlock = next
      contentScopeOwner = nextScope
      contentCommitted = false
      commitContent(props)
    }

    effect(() => {
      const props = readProps()
      untrack(() => render(props, false))
    })
    return [start, anchor]
  })
export default _$suspense
