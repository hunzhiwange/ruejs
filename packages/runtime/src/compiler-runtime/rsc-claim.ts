import { schedulerDrain } from '../runtime-core/reactive-kernel/scheduler-core'
import { getSharedReactiveStorage } from '../runtime-core/reactive-kernel/shared-runtime'
import {
  createOwner,
  runWithOwner,
  disposeOwner,
  getCurrentOwner,
  onOwnerCleanup,
  adoptOwner,
  getOwnerParent,
  type CompiledOwner,
} from '../runtime-core/compiled'
import { onErrorCaptured } from './component-errors'
import {
  claimServerHTML,
  hydrateRange,
  type ClaimPlan,
  type ClaimComponent,
  type RueRootHandle,
  type ClaimRootHandle,
} from './hydrate-claim'
import type { ActionStateEnvironment } from './action-state'
import type { ServerFrame, ClientBoundary, ComponentResolver } from './rsc-frame'

function boundaryActions(boundary: ClientBoundary): ActionStateEnvironment {
  const scope = boundary.identity ?? boundary.id
  const { actionKeys: keys, actionStates: states } = boundary
  if (keys === undefined) return { scope }
  if (!Array.isArray(keys) || !Array.isArray(states) || keys.length !== states.length)
    throw new Error(`Rue mismatched action keys and states in boundary ${boundary.id}`)
  const positions = new Map<string, number>()
  for (const [index, key] of keys.entries()) {
    if (typeof key !== 'string' || positions.has(key))
      throw new Error(`Rue invalid or duplicate action key in boundary ${boundary.id}`)
    positions.set(key, index)
  }
  return { scope, initial: { states, positions } }
}

/** Resolves a fixed manifest entry for each compiled boundary; no payload-to-renderable conversion. */
export async function hydrateServerFrame(
  container: Element,
  frame: ServerFrame,
  resolve: ComponentResolver<ClaimComponent>,
  options: { onError?: (error: unknown) => void } = {},
): Promise<ServerFrameRoot> {
  if (frame.version !== 1) throw new Error('Rue unsupported server frame version')
  const boundaries: ClientBoundary[] = []
  const parents = new Map<string, string>()
  const ids = new Set<string>()
  const collect = (frame: ServerFrame, parent?: string) => {
    if (frame.version !== 1) throw new Error('Rue unsupported server slot version')
    for (const boundary of frame.references) {
      if (ids.has(boundary.id)) throw new Error(`Rue duplicate client boundary ${boundary.id}`)
      ids.add(boundary.id)
      boundaries.push(boundary)
      if (parent !== undefined) parents.set(boundary.id, parent)
      if (boundary.children) collect(boundary.children, boundary.id)
    }
  }
  collect(frame)
  const components = await Promise.all(
    boundaries.map(async boundary => {
      const component = await resolve(boundary.referenceKey, boundary.exportName)
      if (typeof component !== 'function')
        throw new Error(
          `Rue missing compiled client export ${boundary.referenceKey}#${boundary.exportName}`,
        )
      return component
    }),
  )
  const starts = new Map<string, Comment>()
  const ends = new Map<string, Comment>()
  const walker = document.createTreeWalker(container, 128)
  while (walker.nextNode()) {
    const comment = walker.currentNode as Comment
    const match = /^(\/?)r:b:rsc:(\d+)$/.exec(comment.data)
    if (!match) continue
    const map = match[1] ? ends : starts
    if (map.has(match[2]!)) throw new Error(`Rue duplicate DOM client boundary ${match[2]}`)
    map.set(match[2]!, comment)
  }
  // Validate every boundary before attaching any listeners; mismatches never trigger a full render.
  for (const boundary of boundaries) {
    const start = starts.get(boundary.id)
    const end = ends.get(boundary.id)
    if (
      !start ||
      !end ||
      start.parentNode !== end.parentNode ||
      !(start.compareDocumentPosition(end) & 4)
    )
      throw new Error(`Rue hydration mismatch at client boundary ${boundary.id}`)
  }
  const owner = createOwner()
  if (options.onError)
    runWithOwner(owner, () =>
      onErrorCaptured(error => {
        options.onError!(error)
        return false
      }),
    )
  type Entry = { boundary: ClientBoundary; handle: ClaimRootHandle; start: Comment; end: Comment }
  let current: Entry[] = []
  let preserving = false
  let disposed = false
  let slotOwners = new Map<string, CompiledOwner>()
  const slot =
    (slotFrame: ServerFrame, boundaryId: string, owners = slotOwners): ClaimPlan =>
    context => {
      claimServerHTML(slotFrame.html)(context)
      const slotOwner = getCurrentOwner()
      if (slotOwner !== undefined) owners.set(boundaryId, slotOwner)
      const children: Array<{ boundary: ClientBoundary; parent?: string }> = []
      const visit = (value: ServerFrame, parent?: string) => {
        for (const boundary of value.references) {
          children.push({ boundary, parent })
          if (boundary.children) visit(boundary.children, boundary.id)
        }
      }
      visit(slotFrame)
      const childIds = new Set(children.map(({ boundary }) => boundary.id))
      onOwnerCleanup(() => {
        if (owners.get(boundaryId) === slotOwner) owners.delete(boundaryId)
        if (!preserving && owners === slotOwners)
          for (const entry of [...current].reverse())
            if (childIds.has(entry.boundary.id)) entry.handle.unmount(false)
      })
      if (context.claim || preserving || owners !== slotOwners || !children.length) return
      const parent = context.parent
      context.root.track(
        (async () => {
          const mounted = new Map<string, ClaimRootHandle>()
          for (const { boundary, parent: parentId } of children) {
            const component = await resolve(boundary.referenceKey, boundary.exportName)
            if (disposed || owners !== slotOwners || owners.get(boundaryId) !== slotOwner) return
            if (typeof component !== 'function')
              throw new Error(
                `Rue missing compiled client export ${boundary.referenceKey}#${boundary.exportName}`,
              )
            let start: Comment | undefined, end: Comment | undefined
            const scan = document.createTreeWalker(parent, 128)
            while (scan.nextNode()) {
              const comment = scan.currentNode as Comment
              if (comment.data === `r:b:rsc:${boundary.id}`) start = comment
              if (comment.data === `/r:b:rsc:${boundary.id}`) end = comment
            }
            if (!start || !end) throw new Error(`Rue missing reset boundary ${boundary.id}`)
            const handle = hydrateRange(start, end, component, {
              actionState: boundaryActions(boundary),
              parentOwner:
                slotOwners.get(parentId ?? '') ?? mounted.get(parentId ?? '')?.owner ?? slotOwner,
              props: {
                ...boundary.props,
                ...(boundary.children ? { children: slot(boundary.children, boundary.id) } : {}),
              },
            })
            mounted.set(boundary.id, handle)
            const index = current.findIndex(entry => entry.boundary.id === boundary.id)
            const entry = { boundary, handle, start, end }
            if (index < 0) current.push(entry)
            else current[index] = entry
            await handle.ready
          }
        })(),
      )
    }
  const handles: ClaimRootHandle[] = []
  const parentHandles = new Map<string, ClaimRootHandle>()
  try {
    for (let i = 0; i < boundaries.length; i++) {
      const boundary = boundaries[i]!
      const handle = hydrateRange(
        starts.get(boundary.id)!,
        ends.get(boundary.id)!,
        components[i]!,
        {
          actionState: boundaryActions(boundary),
          parentOwner:
            slotOwners.get(parents.get(boundary.id) ?? '') ??
            parentHandles.get(parents.get(boundary.id) ?? '')?.owner ??
            owner,
          props: {
            ...boundary.props,
            ...(boundary.children ? { children: slot(boundary.children, boundary.id) } : {}),
          },
        },
      )
      handles.push(handle)
      parentHandles.set(boundary.id, handle)
      await handle.ready
    }
  } catch (error) {
    for (const handle of handles.reverse()) handle.unmount(false)
    disposeOwner(owner)
    throw error
  }
  current = boundaries.map((boundary, index) => ({
    boundary,
    handle: handles[index]!,
    start: starts.get(boundary.id)!,
    end: ends.get(boundary.id)!,
  }))
  const update = async (nextFrame: ServerFrame): Promise<void> => {
    if (disposed) throw new Error('Rue cannot update an unmounted server frame')
    const nextBoundaries: ClientBoundary[] = []
    const nextActions = new Map<string, ActionStateEnvironment>()
    const nextParents = new Map<string, string>()
    const walk = (frame: ServerFrame, parent?: string) => {
      if (frame.version !== 1) throw new Error('Rue unsupported server frame version')
      for (const boundary of frame.references) {
        if (nextActions.has(boundary.id))
          throw new Error(`Rue duplicate client boundary ${boundary.id}`)
        nextActions.set(boundary.id, boundaryActions(boundary))
        nextBoundaries.push(boundary)
        if (parent !== undefined) nextParents.set(boundary.id, parent)
        if (boundary.children) walk(boundary.children, boundary.id)
      }
    }
    walk(nextFrame)
    const nextComponents = await Promise.all(
      nextBoundaries.map(async boundary => {
        const value = await resolve(boundary.referenceKey, boundary.exportName)
        if (typeof value !== 'function')
          throw new Error(
            `Rue missing compiled client export ${boundary.referenceKey}#${boundary.exportName}`,
          )
        return value
      }),
    )
    if (disposed) return
    const stage =
      container.tagName === 'HTML'
        ? new DOMParser().parseFromString(nextFrame.html, 'text/html').documentElement
        : document.createElement('div')
    if (container.tagName !== 'HTML') stage.innerHTML = nextFrame.html
    const findBoundary = (id: string, scope: Element = stage) => {
      const scan = document.createTreeWalker(scope, 128)
      let start: Comment | undefined, end: Comment | undefined
      while (scan.nextNode()) {
        const node = scan.currentNode as Comment
        if (node.data === `r:b:rsc:${id}`) start = node
        if (node.data === `/r:b:rsc:${id}`) end = node
      }
      if (!start && !end) return null
      if (
        !start ||
        !end ||
        start.parentNode !== end.parentNode ||
        !(start.compareDocumentPosition(end) & 4)
      )
        throw new Error(`Rue missing server frame boundary ${id}`)
      return { start, end }
    }
    const locate = (id: string) => {
      const range = findBoundary(id)
      if (!range) throw new Error(`Rue missing server frame boundary ${id}`)
      return range
    }
    for (const boundary of nextBoundaries) locate(boundary.id)
    const assertMounted = () => {
      if (disposed) throw new Error('Rue cannot update an unmounted server frame')
    }
    const nodesOf = (range: Pick<Entry, 'start' | 'end'>) => {
      const nodes: Node[] = []
      for (let node: Node | null = range.start; node; node = node.nextSibling) {
        nodes.push(node)
        if (node === range.end) break
      }
      return nodes
    }
    const transplant = (entry: Entry, range: Pick<Entry, 'start' | 'end'>, nodes: Node[]) => {
      if (range.start === entry.start) return
      const parent = range.start.parentNode!
      for (const node of nodes) parent.insertBefore(node, range.start)
      for (const node of nodesOf(range)) parent.removeChild(node)
    }
    const oldOwners = slotOwners
    const nextOwners = new Map<string, CompiledOwner>()
    const propsFor = (boundary: ClientBoundary, owners: typeof slotOwners) => ({
      ...boundary.props,
      ...(boundary.children ? { children: slot(boundary.children, boundary.id, owners) } : {}),
    })
    const candidates = current.filter(entry => !entry.handle.disposed)
    const used = new Set<Entry>()
    const planned = new Map<string, Entry>()
    const created: ClaimRootHandle[] = []
    const undo: Array<() => void> = []
    const flush = () => schedulerDrain(getSharedReactiveStorage().scheduler)
    try {
      for (const [i, boundary] of nextBoundaries.entries()) {
        const previous = candidates.find(
          entry =>
            !used.has(entry) &&
            !entry.handle.disposed &&
            (entry.boundary.identity ?? entry.boundary.id) === (boundary.identity ?? boundary.id) &&
            entry.boundary.referenceKey === boundary.referenceKey &&
            entry.boundary.exportName === boundary.exportName,
        )
        if (previous) {
          used.add(previous)
          planned.set(boundary.id, previous)
          continue
        }
        const range = locate(boundary.id)
        const parentId = nextParents.get(boundary.id) ?? ''
        const handle = hydrateRange(range.start, range.end, nextComponents[i]!, {
          props: propsFor(boundary, nextOwners),
          actionState: nextActions.get(boundary.id),
          parentOwner: nextOwners.get(parentId) ?? planned.get(parentId)?.handle.owner ?? owner,
        })
        created.push(handle)
        await handle.ready
        assertMounted()
        planned.set(boundary.id, { boundary, handle, ...range })
      }

      // Capture live positions after preparation: the visible page was still interactive.
      assertMounted()
      // A slot may have closed or reopened while an offline claim was pending.
      const live = current.filter(entry => !entry.handle.disposed)
      if (live.length !== candidates.length || live.some((entry, i) => entry !== candidates[i])) {
        for (const handle of created.reverse()) handle.unmount(false)
        return update(nextFrame)
      }
      preserving = true
      const oldChildren = Array.from(container.childNodes)
      const siblings = new Map<Node, ChildNode[]>()
      for (const entry of live) {
        const parent = entry.start.parentNode
        if (parent && !siblings.has(parent)) siblings.set(parent, Array.from(parent.childNodes))
      }
      const origins = live.map(entry => ({
        entry,
        nodes: nodesOf(entry),
        parent: entry.start.parentNode,
        owner: getOwnerParent(entry.handle.owner),
        start: entry.start.data,
        end: entry.end.data,
      }))
      for (const origin of origins) {
        adoptOwner(origin.entry.handle.owner, owner)
      }
      undo.push(() => {
        for (const origin of origins) {
          const { entry } = origin
          entry.start.data = origin.start
          entry.end.data = origin.end
          // Restoring a parent's slot props may have rebuilt its child markers.
          const range = findBoundary(entry.boundary.id, container)
          if (range) transplant(entry, range, origin.nodes)
          else if (origin.parent) {
            const children = siblings.get(origin.parent)!
            const before =
              children
                .slice(children.indexOf(entry.end) + 1)
                .find(node => node.parentNode === origin.parent) ?? null
            for (const node of origin.nodes) origin.parent.insertBefore(node, before)
          }
          adoptOwner(
            entry.handle.owner,
            oldOwners.get(parents.get(entry.boundary.id) ?? '') ?? origin.owner,
          )
        }
      })
      const ranges = new Map(Array.from(planned.values(), entry => [entry, nodesOf(entry)]))
      const doc = container.ownerDocument
      const active = doc.activeElement
      const view = doc.defaultView
      const focused =
        view &&
        active instanceof view.HTMLElement &&
        Array.from(used).some(entry => ranges.get(entry)!.some(node => node.contains(active)))
          ? active
          : null
      const input =
        view &&
        (focused instanceof view.HTMLInputElement || focused instanceof view.HTMLTextAreaElement)
          ? focused
          : null
      const selectionStart = input?.selectionStart
      const selectionEnd = input?.selectionEnd
      const direction = input?.selectionDirection
      const next: Entry[] = []
      const retained = new Set<ClaimRootHandle>()
      const mayHideChildren = new Set<string>()
      for (const boundary of nextBoundaries) {
        const entry = planned.get(boundary.id)!
        const range = findBoundary(boundary.id)
        // A preserved client parent can have collapsed its server slot.
        const parentId = nextParents.get(boundary.id) ?? ''
        if (used.has(entry) || mayHideChildren.has(parentId)) mayHideChildren.add(boundary.id)
        if (!range && mayHideChildren.has(parentId)) continue
        if (!range) throw new Error(`Rue missing server frame boundary ${boundary.id}`)
        transplant(entry, range, ranges.get(entry)!)
        entry.start.data = `r:b:rsc:${boundary.id}`
        entry.end.data = `/r:b:rsc:${boundary.id}`
        adoptOwner(
          entry.handle.owner,
          nextOwners.get(parentId) ?? planned.get(parentId)?.handle.owner ?? owner,
        )
        if (used.has(entry)) {
          undo.push(() => {
            entry.handle.updateProps(propsFor(entry.boundary, oldOwners))
            flush()
          })
          entry.handle.updateProps(propsFor(boundary, nextOwners))
          // Materialize updated slot markers before transferring nested ranges.
          flush()
        }
        assertMounted()
        next.push({ ...entry, boundary })
        retained.add(entry.handle)
      }
      assertMounted()
      container.replaceChildren(...Array.from(stage.childNodes))
      undo.push(() => container.replaceChildren(...oldChildren))
      if (
        focused?.isConnected &&
        container.contains(focused) &&
        (!doc.activeElement || doc.activeElement === doc.body)
      ) {
        focused.focus({ preventScroll: true })
        if (
          input &&
          doc.activeElement === input &&
          selectionStart != null &&
          selectionEnd != null &&
          input.selectionStart !== null &&
          (input.selectionStart !== selectionStart ||
            input.selectionEnd !== selectionEnd ||
            input.selectionDirection !== direction)
        ) {
          input.setSelectionRange(selectionStart, selectionEnd, direction ?? undefined)
        }
      }
      await Promise.all(next.map(entry => entry.handle.ready))
      assertMounted()
      slotOwners = nextOwners
      current = next
      parents.clear()
      for (const [id, parent] of nextParents) parents.set(id, parent)
      for (const { entry } of origins.reverse())
        if (!retained.has(entry.handle)) entry.handle.unmount(false)
      for (const handle of created) if (!retained.has(handle)) handle.unmount(false)
    } catch (error) {
      if (slotOwners === nextOwners) throw error
      const failures: unknown[] = []
      for (const restore of undo.reverse()) {
        if (disposed) break
        try {
          restore()
        } catch (failure) {
          failures.push(failure)
        }
      }
      for (const handle of created.reverse()) handle.unmount(false)
      if (failures.length)
        throw new AggregateError([error, ...failures], 'Rue failed to restore server frame')
      throw error
    } finally {
      preserving = false
    }
  }
  let updates = Promise.resolve()
  return {
    update(nextFrame) {
      const pending = updates.then(() => update(nextFrame))
      updates = pending.catch(() => {})
      return pending
    },
    ready: Promise.resolve(),
    unmount(removeDOM = true) {
      if (disposed) return
      disposed = true
      for (const entry of current.reverse()) entry.handle.unmount(false)
      disposeOwner(owner)
      if (removeDOM) container.replaceChildren()
    },
  }
}

export interface ServerFrameRoot extends RueRootHandle {
  update(frame: ServerFrame): Promise<void>
}
