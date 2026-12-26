import { commitFragment } from './fragment-updates'
import { getSharedReactiveStorage } from '../runtime-core/reactive-kernel/shared-runtime'
import { schedulerSchedule } from '../runtime-core/reactive-kernel/scheduler-core'
import { resolvePosition } from './block-position'
import {
  adoptOwner,
  createOwner,
  disposeOwner,
  renderEffect as effect,
  getCurrentOwner,
  onOwnerCleanup,
  runOwnerLifecycle,
  runWithOwner,
  untrack,
  withOwnerContext,
  type CompiledOwner,
} from '../runtime-core/compiled'
import {
  createComment,
  createDocumentFragment,
  createTextNode,
  insertBefore,
  removeChild,
  withDOMHostOperations,
} from './dom.browser'
/** A compiler-declared inclusive range. Empty output is always [null, null]. */
export type BlockRange = readonly [Node | null, Node | null]
export type BlockSetup = (parent: ParentNode | null) => BlockRange
export interface BlockRecord {
  readonly first: Node | null
  readonly last: Node | null
  __rue_cleanup_bucket: Array<() => void>
  __rue_compiled_mount(parent: ParentNode | null, before?: Node | null): Node | null
  dispose(): void
}
type FocusableBlockRange = Pick<BlockRecord, 'first' | 'last'>

type PortableRootRecord = { recreate: () => BlockRecord; claimed: boolean }
const portableRoots = new WeakMap<BlockRecord, PortableRootRecord>()

/** Registers a one-shot JSX root so opaque value boundaries can recreate it on reuse. */
export const _$registerPortableCompiledRoot = (
  root: BlockRecord,
  recreate: () => BlockRecord,
): void => {
  portableRoots.set(root, { recreate, claimed: false })
}

/** Claim a JSX value for mounting, recreating its one-shot handle when reused. */
export const _$claimCompiledRoot = (root: BlockRecord): BlockRecord => {
  const record = portableRoots.get(root)
  if (record == null) return root
  if (!record.claimed) {
    record.claimed = true
    return root
  }
  return record.recreate()
}

export const moveBlockRange = (
  first: Node | null,
  last: Node | null,
  parent: ParentNode,
  before: Node | null,
): void => {
  let node = first
  while (node != null) {
    const next = node.nextSibling
    insertBefore(parent, node, before)
    // A staged endpoint can stand for a connected node outside this fragment.
    // Stop at its position before following siblings we just appended.
    if (node === last || resolvePosition(node) === last) break
    node = next
  }
}

export const _$compiledRoot = (setup: BlockSetup): BlockRecord => {
  const owner = createOwner()
  let first: Node | null = null
  let last: Node | null = null
  let mounted = false
  let disposed = false
  const cleanups: Array<() => void> = []
  const dispose = () => {
    if (disposed) return
    disposed = true
    const nodes: Node[] = []
    let cursor = first
    while (cursor != null) {
      nodes.push(cursor)
      if (cursor === last) break
      cursor = cursor.nextSibling
    }
    try {
      disposeOwner(owner)
      for (const cleanup of cleanups.splice(0)) cleanup()
    } finally {
      for (const node of nodes) {
        if (node.parentNode) removeChild(node.parentNode, node)
      }
      first = last = null
    }
  }
  const root: BlockRecord = {
    get first() {
      return first
    },
    get last() {
      return last
    },
    __rue_cleanup_bucket: cleanups,
    __rue_compiled_mount(parent, before = null) {
      portableRoots.get(root)!.claimed = true
      if (disposed) throw new Error('disposed')
      if (mounted) throw new Error('mounted')
      mounted = true
      adoptOwner(owner, getCurrentOwner())
      // Setup appends its output before returning the declared range. Retain only
      // the preceding boundary so failed setup can remove its unfinished tail.
      const preceding = parent?.lastChild ?? null
      try {
        runOwnerLifecycle(owner, 'beforeMount')
        withDOMHostOperations(parent, () => {
          const staging = parent == null ? null : createDocumentFragment(parent)
          ;[first, last] = runWithOwner(owner, () => untrack(() => setup(staging ?? parent)))!
          if (staging != null) {
            moveBlockRange(first, last, staging, null)
            insertBefore(parent!, staging, before)
          }
          return first
        })
        runWithOwner(owner, () => onOwnerCleanup(dispose))
        runOwnerLifecycle(owner, 'mounted')
        return first
      } catch (error) {
        if (parent && first === null && (!preceding || preceding.parentNode === parent)) {
          let node = preceding ? preceding.nextSibling : parent.firstChild
          while (node) {
            const next = node.nextSibling
            removeChild(parent, node)
            node = next
          }
        }
        try {
          dispose()
        } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], 'mount failed')
        }
        throw error
      }
    },
    dispose,
  }
  _$registerPortableCompiledRoot(root, () => _$compiledRoot(setup))
  return root
}

export interface CompiledBranchCase {
  __rue_compiled_branch_key: unknown
  __rue_compiled_branch_refresh?: boolean
  create: () => BlockRecord
}
export type CompiledBranchFactory = () => CompiledBranchCase

type FocusState = {
  path: number[]
  start: number | null
  end: number | null
  direction: 'forward' | 'backward' | 'none' | null
}
const captureBlockPath = (block: FocusableBlockRange, target: Node): number[] | undefined => {
  let root: Node | null = block.first
  let index = 0
  while (root) {
    if (root === target || root.contains(target)) break
    if (root === block.last) return
    root = root.nextSibling
    index++
  }
  if (!root) return
  const path: number[] = []
  let node = target
  while (node !== root) {
    let sibling = node.previousSibling
    let offset = 0
    while (sibling) {
      offset++
      sibling = sibling.previousSibling
    }
    path.unshift(offset)
    if (!node.parentNode) return
    node = node.parentNode
  }
  path.unshift(index)
  return path
}
const SELECTION_INPUT_TYPES = /* @__PURE__ */ new Set(['text', 'search', 'url', 'tel', 'password'])
const supportsTextSelection = (node: Element): node is HTMLInputElement | HTMLTextAreaElement => {
  if (typeof (node as HTMLInputElement).setSelectionRange !== 'function') return false
  const tagName = node.tagName.toUpperCase()
  if (tagName === 'TEXTAREA') return true
  if (tagName === 'INPUT') {
    const type = ((node as HTMLInputElement).type || 'text').toLowerCase()
    return SELECTION_INPUT_TYPES.has(type)
  }
  return false
}
export const captureBlockFocus = (
  block: FocusableBlockRange | undefined,
): FocusState | undefined => {
  if (!block) return
  const active = block.first?.ownerDocument?.activeElement ?? null
  if (!active) return
  const path = captureBlockPath(block, active)
  if (!path) return
  let start: number | null = null
  let end: number | null = null
  let direction: FocusState['direction'] = null
  if (supportsTextSelection(active)) {
    try {
      start = active.selectionStart ?? null
      end = active.selectionEnd ?? null
      direction = active.selectionDirection ?? null
    } catch {
      start = null
      end = null
      direction = null
    }
  }
  return {
    path,
    start,
    end,
    direction,
  }
}
export const restoreBlockFocus = (block: FocusableBlockRange, focus: FocusState | undefined) => {
  if (!focus) return
  let node = block.first
  for (let depth = 0; depth < focus.path.length; depth++) {
    if (depth > 0) node = node?.firstChild ?? null
    for (let i = 0; i < focus.path[depth]; i++) {
      if (depth === 0 && node === block.last) return
      node = node?.nextSibling ?? null
    }
  }
  if (!(node instanceof HTMLElement)) return
  node.focus()
  if (focus.start != null && focus.end != null && supportsTextSelection(node)) {
    try {
      node.setSelectionRange(focus.start, focus.end, focus.direction ?? undefined)
    } catch {
      // Ignore InvalidStateError or platform-specific selection restoration failures.
    }
  }
}

let patchingRow = false

export function withRowPatch(patch: () => void): void {
  const previous = patchingRow
  patchingRow = true
  try {
    patch()
  } finally {
    patchingRow = previous
  }
}

// An ancestor can already have queued props for a child of this branch.
// Retire disabled cases during the row patch, before those props read the new row.
function branchEffect(select: () => void) {
  let handle: ReturnType<typeof effect> | undefined
  handle = effect(select, {
    scheduler: run => {
      if (!handle) return run()
      schedulerSchedule(
        getSharedReactiveStorage().scheduler,
        handle.id,
        run,
        undefined,
        patchingRow,
      )
    },
  })
  return handle
}

/** The selector returns one fixed record shape; only its factory runs untracked. */
export const _$compiledBranchAt = (
  parent: ParentNode,
  before: Node | null,
  select: CompiledBranchFactory,
): ReturnType<typeof effect> => {
  let active: BlockRecord | undefined
  let key: unknown
  let initialized = false
  const cleanup = () => {
    const previous = active
    active = undefined
    key = undefined
    initialized = false
    previous?.dispose()
  }
  onOwnerCleanup(cleanup)
  const runner = branchEffect(() => {
    const selected = select()
    if (
      initialized &&
      Object.is(key, selected.__rue_compiled_branch_key) &&
      !selected.__rue_compiled_branch_refresh
    )
      return
    untrack(() => {
      const focus = captureBlockFocus(active)
      let next: BlockRecord | undefined
      try {
        cleanup()
        next = selected.create()
        next.__rue_compiled_mount(before?.parentNode ?? parent, before)
      } catch (error) {
        try {
          next?.dispose()
        } finally {
          commitFragment(before)
        }
        throw error
      }
      active = next
      key = selected.__rue_compiled_branch_key
      initialized = true
      commitFragment(before)
      restoreBlockFocus(next, focus)
    })
  })
  const stop = runner.dispose.bind(runner)
  runner.dispose = () => {
    stop()
    cleanup()
  }
  return runner
}

type SetupRegion = {
  <T>(key: string, initialize: () => T): T
  iteration(key: string): string
}
type RegionalSelector = (region: SetupRegion) => CompiledBranchCase

// Each mounted selector owns its cache. A loop path includes every enclosing
// iteration, even when a conditional skipped setup in an earlier iteration.
function regionalSelector(select: RegionalSelector): CompiledBranchFactory {
  const entries = new Map<string, { owner: CompiledOwner; value: unknown }>()
  const visited = new Set<string>()
  const counts = new Map<string, number>()
  const region: SetupRegion = <T>(key: string, initialize: () => T) => {
    visited.add(key)
    const cached = entries.get(key)
    if (cached) return cached.value as T
    const owner = createOwner()
    try {
      // A failed initializer has no cache entry. Its reads must be able to
      // invalidate the selector so a caught exception can recover.
      const value = withOwnerContext(owner, initialize) as T
      entries.set(key, { owner, value })
      return value
    } catch (error) {
      disposeOwner(owner)
      throw error
    }
  }
  region.iteration = key => {
    const index = counts.get(key) ?? 0
    counts.set(key, index + 1)
    return key + '/' + index
  }
  return () => {
    visited.clear()
    counts.clear()
    const selected = select(region)
    let errors: unknown[] | undefined
    for (const [key, entry] of entries) {
      if (visited.has(key)) continue
      entries.delete(key)
      try {
        disposeOwner(entry.owner)
      } catch (error) {
        ;(errors ??= []).push(error)
      }
    }
    if (errors?.length === 1) throw errors[0]
    if (errors) throw new AggregateError(errors, 'setup region cleanup')
    return selected
  }
}

export function _$compiledBranch(select: CompiledBranchFactory): BlockRecord
export function _$compiledBranch(select: RegionalSelector, regional: true): BlockRecord
export function _$compiledBranch(
  select: CompiledBranchFactory | RegionalSelector,
  regional = false,
): BlockRecord {
  return _$compiledRoot(parent => {
    if (parent == null) throw new Error('A compiled branch requires a mount parent')
    const first = createTextNode('')
    const anchor = createComment('rue:compiled-branch')
    insertBefore(parent, first, null)
    insertBefore(parent, anchor, null)
    onOwnerCleanup(() => {
      if (first.parentNode) removeChild(first.parentNode, first)
      if (anchor.parentNode) removeChild(anchor.parentNode, anchor)
    })
    _$compiledBranchAt(
      parent,
      anchor,
      regional ? regionalSelector(select) : (select as CompiledBranchFactory),
    )
    return [first, anchor]
  })
}
