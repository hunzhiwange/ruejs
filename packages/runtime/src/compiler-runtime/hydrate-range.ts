import { actionRowPath, inheritActionPath } from './action-state'
import { dispatchComponentError } from './component-errors'
import {
  createOwner,
  disposeOwner,
  renderEffect as effect,
  getCurrentOwner,
  onOwnerCleanup,
  runWithOwner,
  signal,
  untrack,
  type CompiledOwner,
} from '../runtime-core/compiled'
import { listMarker, marker } from './node-plan'

export type Props = Record<string, any>
export type ClaimPlan = (context: ClaimContext) => void
export interface RootState {
  ready: Promise<void>
  track(promise: Promise<void>): void
  committed: boolean
  after: Array<() => void>
  pending: Promise<void>[]
  ends: WeakMap<Comment, Comment>
  skipped: WeakMap<Node, Node | null>
  implicitTbodies: WeakSet<Element>
}
export interface ClaimContext {
  onElement?: (node: Element, props: Readonly<Record<string, unknown>>) => void
  parent: Node
  next: Node | null
  end: Node | null
  path: string
  claim: boolean
  root: RootState
}
class HydrationMismatchError extends Error {}
export const captureClaimError = (error: unknown, owner: CompiledOwner): boolean =>
  !(error instanceof HydrationMismatchError) &&
  dispatchComponentError(error, owner, 'component claim')
export const mismatch = (context: ClaimContext, expected: string): never => {
  throw new HydrationMismatchError(
    `Rue hydration mismatch at ${context.path}: expected ${expected}, found ${context.next?.nodeName ?? 'end'}`,
  )
}
export const insert = <T extends Node>(context: ClaimContext, node: T): T => {
  context.parent.insertBefore(node, context.end)
  return node
}
const afterNode = (context: ClaimContext, node: Node): Node | null => {
  if (node.nextSibling) return node.nextSibling
  const parent = node.parentNode
  if (parent && parent !== context.parent && context.root.implicitTbodies.has(parent as Element)) {
    return parent.nextSibling
  }
  return null
}
export const advanceSkipped = (context: ClaimContext): Node | null => {
  let node = context.next
  while (node) {
    if (context.root.skipped.has(node)) {
      node = context.root.skipped.get(node) ?? null
      continue
    }
    if (
      node.nodeType === 1 &&
      context.root.implicitTbodies.has(node as Element) &&
      node.parentNode === context.parent
    ) {
      node = node.firstChild ?? node.nextSibling
      continue
    }
    break
  }
  context.next = node
  return node
}
export const take = (context: ClaimContext, kind: number, expected: string): Node => {
  const node = advanceSkipped(context)
  if (!node || node === context.end || node.nodeType !== kind) return mismatch(context, expected)
  context.next = afterNode(context, node)
  return node
}
export const claimMarker = (context: ClaimContext, id: string, end = false): Comment => {
  const data = marker(id, end)
  if (!context.claim) return insert(context, document.createComment(data))
  const node = take(context, 8, `<!--${data}-->`) as Comment
  if (node.data !== data) {
    context.next = node
    mismatch(context, `<!--${data}-->`)
  }
  return node
}
export const finish = (context: ClaimContext) => {
  if (context.claim && advanceSkipped(context) !== context.end)
    mismatch(context, 'end of compiled node sequence')
}
export const scoped = (context: ClaimContext, id: string): ClaimContext => ({
  ...context,
  path: `${context.path}/${id}`,
})
export const sync = (context: ClaimContext, child: ClaimContext) => {
  context.next = child.next
}
export interface Range {
  start: Comment
  end: Comment
  context: ClaimContext
}
export const openRange = (context: ClaimContext, id: string): Range => {
  const current = scoped(context, id)
  const label = `b:${id}`
  const start = claimMarker(current, label)
  let end: Comment
  if (current.claim) {
    const cached = current.root.ends.get(start)
    if (cached) end = cached
    else {
      // One sibling scan records every nested range pair. Nested claims then use O(1) lookups.
      const stack: Comment[] = [start]
      let node = current.next
      while (node && node !== current.end && stack.length) {
        if (node.nodeType === 8) {
          const comment = node as Comment
          if (comment.data.startsWith('r:b:')) stack.push(comment)
          else if (comment.data.startsWith('/r:b:')) {
            const opening = stack.pop()!
            if (comment.data !== '/' + opening.data) {
              current.next = comment
              mismatch(current, `<!--/${opening.data}-->`)
            }
            current.root.ends.set(opening, comment)
          }
        }
        if (stack.length) node = node.nextSibling
      }
      if (stack.length || !node) mismatch(current, `<!--${marker(label, true)}-->`)
      end = node as Comment
    }
    context.next = afterNode(current, end)
  } else end = insert(current, document.createComment(marker(label, true)))
  return {
    start,
    end,
    context: {
      ...current,
      parent: start.parentNode ?? current.parent,
      next: start.nextSibling,
      end,
    },
  }
}
export const removeRange = (range: Range, inclusive = true) => {
  let node: Node | null = inclusive ? range.start : range.start.nextSibling
  const stop = inclusive ? range.end.nextSibling : range.end
  while (node && node !== stop) {
    const next: Node | null = node.nextSibling
    node.parentNode?.removeChild(node)
    node = next
  }
}
export const own = (parent: CompiledOwner | undefined, run: () => void) => {
  const owner = parent === undefined ? createOwner() : runWithOwner(parent, createOwner)!
  try {
    runWithOwner(owner, run)
  } catch (error) {
    disposeOwner(owner)
    throw error
  }
  return owner
}
export const _$claimRange = (
  context: ClaimContext,
  id: string,
  read: () => unknown,
  yes: ClaimPlan,
  no: ClaimPlan,
) => {
  const range = openRange(context, id)
  const parent = getCurrentOwner()
  let owner: CompiledOwner | undefined
  let previous: boolean | undefined
  effect(() => {
    const value = !!read()
    if (previous === value) return
    if (owner) {
      disposeOwner(owner)
      removeRange(range, false)
    }
    const child = {
      ...range.context,
      parent: range.start.parentNode!,
      claim: previous === undefined && context.claim,
      next: range.start.nextSibling,
    }
    owner = own(parent, () =>
      untrack(() => {
        ;(value ? yes : no)(child)
        finish(child)
      }),
    )
    previous = value
  })
  onOwnerCleanup(() => {
    if (owner) disposeOwner(owner)
  })
}
export const _$claimList = <T>(
  context: ClaimContext,
  id: string,
  read: () => readonly T[],
  row: (read: () => T, index: () => number, items: () => readonly T[]) => ClaimPlan,
  key: ((value: T, index: number, items: readonly T[]) => unknown) | null,
) => {
  const range = openRange(context, id)
  const parent = getCurrentOwner()
  type Entry = {
    range: Range
    owner: CompiledOwner
    value: ReturnType<typeof signal<T>>
    items: ReturnType<typeof signal<readonly T[]>>
    index: ReturnType<typeof signal<number>>
  }
  let entries = new Map<unknown, Entry>()
  let initial = true
  effect(() => {
    const values = read()
    const rows = new Map<unknown, { value: T; index: number }>()
    const length = values.length
    for (let index = 0; index < length; index++) {
      if (!(index in values)) continue
      const value = values[index]
      const identity = key ? key(value, index, values) : index
      if (rows.has(identity))
        throw new Error(`Rue duplicate list key at ${range.context.path}/${index}`)
      rows.set(identity, { value, index })
    }
    untrack(() => {
      const next = new Map<unknown, Entry>()
      const created: Entry[] = []
      const updates: Array<() => void> = []
      const staging = document.createDocumentFragment()
      const listContext = {
        ...range.context,
        parent: initial ? range.start.parentNode! : staging,
        end: initial ? range.end : null,
        next: initial ? range.start.nextSibling : null,
        claim: initial && context.claim,
      }
      try {
        for (const [identity, { value, index }] of rows) {
          let entry = entries.get(identity)
          if (entry) {
            const existing = entry
            updates.push(() => {
              existing.value.set(value)
              existing.index.set(index)
              existing.items.set(values)
            })
          } else {
            const rowMarker = listMarker(identity)
            const item = openRange(listContext, rowMarker)
            item.context.path = `${range.context.path}/${index}`
            let valueSignal!: ReturnType<typeof signal<T>>
            let items!: Entry['items']
            let indexSignal!: ReturnType<typeof signal<number>>
            const owner = own(parent, () => {
              inheritActionPath(getCurrentOwner()!, actionRowPath(id, rowMarker, !!key))
              valueSignal = signal(value)
              indexSignal = signal(index)
              items = signal(values)
              row(
                () => valueSignal.get(),
                () => indexSignal.get(),
                () => items.get(),
              )(item.context)
              finish(item.context)
            })
            entry = { range: item, owner, value: valueSignal, index: indexSignal, items }
            created.push(entry)
          }
          next.set(identity, entry)
        }
        if (initial) finish(listContext)
      } catch (error) {
        for (const entry of created) {
          disposeOwner(entry.owner)
          if (!initial) removeRange(entry.range)
        }
        throw error
      }
      for (const update of updates) update()
      for (const [key, entry] of entries)
        if (!next.has(key)) {
          disposeOwner(entry.owner)
          removeRange(entry.range)
        }
      if (!initial) {
        const container = range.end.parentNode!
        const active = range.end.ownerDocument.activeElement
        let before = range.end
        const ordered = Array.from(next.values())
        for (let index = ordered.length - 1; index >= 0; index--) {
          const entry = ordered[index]
          const { start, end } = entry.range
          if (end.nextSibling !== before) {
            // Leave the focused row attached. Earlier rows will move before its start.
            const containsFocus =
              active &&
              start.parentNode === container &&
              start.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING &&
              end.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_PRECEDING
            if (!containsFocus) moveContent(entry, container, before)
          }
          before = start
        }
      }
      entries = next
      initial = false
    })
  })
  onOwnerCleanup(() => {
    for (const entry of entries.values()) disposeOwner(entry.owner)
  })
}
export interface OwnedRange {
  range: Range
  owner: CompiledOwner
}
export const mountContent = (outer: Range, plan: ClaimPlan, initial: boolean): OwnedRange => {
  const context = {
    ...outer.context,
    parent: outer.start.parentNode!,
    next: outer.start.nextSibling,
    claim: initial && outer.context.claim,
  }
  const range = openRange(context, 'content')
  const owner = own(getCurrentOwner(), () => {
    plan(range.context)
    finish(range.context)
  })
  if (initial) finish(context)
  return { range, owner }
}
export const disposeContent = (content: OwnedRange) => {
  disposeOwner(content.owner)
  removeRange(content.range)
}
export const moveContent = (content: OwnedRange, parent: Node, before: Node | null) => {
  let node: Node | null = content.range.start
  while (node) {
    const next: Node | null = node.nextSibling
    parent.insertBefore(node, before)
    if (node === content.range.end) break
    node = next
  }
}
