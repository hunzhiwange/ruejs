import { commitFragment } from '../fragment-updates'
import { resumeElement } from '../block-hydration'
import { _$compiledRoot, type BlockRecord } from '../block'
import {
  renderEffect as effect,
  getCurrentOwner,
  isOwnerDeactivated,
  onOwnerCleanup,
  registerOwnerLifecycle,
  untrack,
} from '../../runtime-core/compiled'
import { appendChild, createComment, insertBefore, createElement } from '../dom.browser'
import type { CompiledBlock } from '../types'
import { mountSlot, targetBefore } from './shared'
import {
  runTransitionPhase,
  transitionTime,
  type ActiveTransition,
  type CompiledTransitionProps,
} from './transition-phase'
export interface CompiledTransitionGroupProps extends CompiledTransitionProps {
  tag?: string
  moveClass?: string
}

const elementNodes = (nodes: NodeList | readonly Node[]): HTMLElement[] => {
  const elements: HTMLElement[] = []
  for (const node of Array.from(nodes)) {
    if (node.nodeType === Node.ELEMENT_NODE) elements.push(node as HTMLElement)
  }
  return elements
}

const splitClasses = (value: string | undefined): string[] =>
  value == null ? [] : value.split(/\s+/).filter(Boolean)

const removeClasses = (element: HTMLElement, value: string | undefined): void => {
  const tokens = splitClasses(value)
  if (tokens.length) element.classList.remove(...tokens)
}

/** Animate mutations produced by the compiled keyed reconciler without interpreting its values. */
export const _$transitionGroup = (readProps: () => CompiledTransitionGroupProps): BlockRecord => {
  let props!: CompiledTransitionGroupProps
  let start!: Comment
  let anchor!: Comment
  let block: CompiledBlock | undefined
  let group: ParentNode | undefined
  let observer: MutationObserver | undefined
  let disposed = false
  let deactivated = false
  const phases = new Set<ActiveTransition>()
  const leaving = new WeakSet<HTMLElement>()
  const leavingSnapshots = new Set<HTMLElement>()
  let snapshots = new Map<HTMLElement, HTMLElement>()
  let previousOrder: HTMLElement[] = []
  const enterPhases = new WeakMap<HTMLElement, ActiveTransition>()
  const movePhases = new WeakMap<HTMLElement, ActiveTransition>()
  const enterTransientClasses = new WeakMap<HTMLElement, readonly string[]>()
  const moveTransientClasses = new WeakMap<HTMLElement, readonly string[]>()
  const moveBaseStyles = new WeakMap<HTMLElement, { transform: string; transition: string }>()
  let positions = new Map<
    HTMLElement,
    { left: number; top: number; offsetLeft: number; offsetTop: number }
  >()
  const currentElements = (): HTMLElement[] => {
    if (disposed || block == null || anchor == null) return []
    const host = props.tag != null ? group : anchor.parentNode
    if (host == null || anchor.parentNode !== host) return []
    if (props.tag == null && (start == null || start.parentNode !== host)) return []
    const elements: HTMLElement[] = []
    let node: Node | null = props.tag != null ? host.firstChild : start.nextSibling
    while (node != null && node !== anchor) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const element = node as HTMLElement
        if (!leaving.has(element)) elements.push(element)
      }
      node = node.nextSibling
    }
    return elements
  }
  const measurePosition = (element: HTMLElement) => {
    const elementRect = element.getBoundingClientRect()
    const groupRect = group instanceof Element ? group.getBoundingClientRect() : undefined
    return {
      left: elementRect.left - (groupRect?.left ?? 0),
      top: elementRect.top - (groupRect?.top ?? 0),
      offsetLeft: element.offsetLeft,
      offsetTop: element.offsetTop,
    }
  }
  const stripTransientState = (snapshot: HTMLElement, source: HTMLElement) => {
    const name = props.name ?? 'rue'
    removeClasses(snapshot, props.enterFromClass ?? `${name}-enter-from`)
    removeClasses(snapshot, props.enterActiveClass ?? `${name}-enter-active`)
    removeClasses(snapshot, props.enterToClass ?? `${name}-enter-to`)
    removeClasses(snapshot, props.appearFromClass)
    removeClasses(snapshot, props.appearActiveClass)
    removeClasses(snapshot, props.appearToClass)
    removeClasses(snapshot, props.moveClass ?? `${name}-move`)
    const recordedEnter = enterTransientClasses.get(source)
    if (recordedEnter?.length) snapshot.classList.remove(...recordedEnter)
    const recordedMove = moveTransientClasses.get(source)
    if (recordedMove?.length) snapshot.classList.remove(...recordedMove)
    const activeMoveStyle = moveBaseStyles.get(source)
    if (activeMoveStyle != null) {
      snapshot.style.transform = activeMoveStyle.transform
      snapshot.style.transition = activeMoveStyle.transition
    }
  }
  const cloneSnapshot = (element: HTMLElement): HTMLElement => {
    const snapshot = element.cloneNode(true) as HTMLElement
    stripTransientState(snapshot, element)
    return snapshot
  }
  const track = (element: HTMLElement, phase: 'enter' | 'leave', done?: () => void) => {
    if (phase === 'enter') enterPhases.get(element)?.cancel()
    const name = props.name ?? 'rue'
    const enterTokens =
      phase === 'enter'
        ? [
            ...splitClasses(props.enterFromClass ?? `${name}-enter-from`),
            ...splitClasses(props.enterActiveClass ?? `${name}-enter-active`),
            ...splitClasses(props.enterToClass ?? `${name}-enter-to`),
          ]
        : undefined
    let control: ActiveTransition | undefined
    let settled = false
    const clear = () => {
      if (control) {
        phases.delete(control)
        if (phase === 'enter' && enterPhases.get(element) === control) {
          enterPhases.delete(element)
          enterTransientClasses.delete(element)
        }
      }
    }
    const raw = runTransitionPhase(element, props, phase, () => {
      settled = true
      clear()
      done?.()
    })
    control = {
      cancel() {
        if (settled) return
        settled = true
        clear()
        raw.cancel()
      },
    }
    if (!settled) {
      phases.add(control)
      if (phase === 'enter') {
        enterPhases.set(element, control)
        if (enterTokens?.length) enterTransientClasses.set(element, enterTokens)
      }
    }
  }
  const trackMove = (element: HTMLElement, deltaX: number, deltaY: number) => {
    movePhases.get(element)?.cancel()
    const moveTokens = splitClasses(props.moveClass ?? `${props.name ?? 'rue'}-move`)
    const previousTransform = element.style.transform
    const previousTransition = element.style.transition
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let control: ActiveTransition
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer)
      if (moveTokens.length) element.classList.remove(...moveTokens)
      element.style.transform = previousTransform
      element.style.transition = previousTransition
      phases.delete(control)
      if (movePhases.get(element) === control) {
        movePhases.delete(element)
        moveBaseStyles.delete(element)
        moveTransientClasses.delete(element)
      }
    }
    const finish = () => {
      if (settled) return
      settled = true
      cleanup()
    }
    control = {
      cancel() {
        if (settled) return
        settled = true
        cleanup()
      },
    }
    movePhases.set(element, control)
    moveBaseStyles.set(element, { transform: previousTransform, transition: previousTransition })
    if (moveTokens.length) moveTransientClasses.set(element, moveTokens)
    phases.add(control)
    element.style.transition = 'none'
    element.style.transform = `translate(${deltaX}px, ${deltaY}px)`
    void element.offsetHeight
    if (moveTokens.length) element.classList.add(...moveTokens)
    element.style.transition = previousTransition
    element.style.transform = previousTransform
    timer = setTimeout(finish, transitionTime(props.duration, 'enter'))
  }
  const capturePositions = () => {
    const elements = currentElements()
    const next = new Map<
      HTMLElement,
      { left: number; top: number; offsetLeft: number; offsetTop: number }
    >()
    for (const element of elements) {
      next.set(element, measurePosition(element))
    }
    positions = next
    previousOrder = elements
    snapshots = new Map(elements.map(element => [element, cloneSnapshot(element)]))
  }
  const isAtOrBeforeAnchor = (node: Node, parent: ParentNode): boolean => {
    if (node.parentNode !== parent) return false
    if (node === anchor) return true
    if (anchor.parentNode !== parent) return false
    for (let cursor: Node | null = node.nextSibling; cursor != null; cursor = cursor.nextSibling) {
      if (cursor === anchor) return true
    }
    return false
  }
  const observe = (parent: ParentNode) => {
    observer = new MutationObserver(records => {
      if (
        disposed ||
        deactivated ||
        anchor.parentNode !== parent ||
        !anchor.isConnected ||
        parent.nodeType === Node.DOCUMENT_FRAGMENT_NODE ||
        (props.tag == null && start.parentNode !== parent)
      ) {
        return
      }
      const added = new Set<HTMLElement>()
      const firstMutation = new WeakMap<HTMLElement, 'added' | 'removed'>()
      const removed: Array<{
        element: HTMLElement
        parent: ParentNode
        before: Node | null
      }> = []
      for (const record of records) {
        if (record.type !== 'childList' || record.target !== parent) continue
        for (const element of elementNodes(record.addedNodes)) {
          if (!firstMutation.has(element)) firstMutation.set(element, 'added')
          added.add(element)
        }
        for (const element of elementNodes(record.removedNodes)) {
          if (!firstMutation.has(element)) firstMutation.set(element, 'removed')
          removed.push({
            element,
            parent: record.target as ParentNode,
            before: record.nextSibling,
          })
        }
      }
      const current = currentElements()
      const currentSet = new Set(current)
      const moved = new Set(
        removed
          .map(({ element }) => element)
          .filter(element => added.has(element) && firstMutation.get(element) === 'removed'),
      )
      const entering: HTMLElement[] = []
      for (const element of added) {
        if (!moved.has(element) && !leaving.has(element) && currentSet.has(element)) {
          entering.push(element)
        }
      }
      const seenRemoved = new Set<HTMLElement>()
      const leavingRemovals: Array<{
        element: HTMLElement
        parent: ParentNode
        before: Node | null
      }> = []
      for (const entry of removed) {
        const { element } = entry
        if (
          seenRemoved.has(element) ||
          moved.has(element) ||
          leaving.has(element) ||
          element.isConnected ||
          !snapshots.has(element)
        ) {
          continue
        }
        seenRemoved.add(element)
        leavingRemovals.push(entry)
      }
      const orderChanged =
        current.length !== previousOrder.length ||
        current.some((element, index) => element !== previousOrder[index])
      if (entering.length === 0 && leavingRemovals.length === 0 && !orderChanged) return

      for (const element of entering) {
        track(element, 'enter')
      }

      const previousIndex = new Map<HTMLElement, number>()
      previousOrder.forEach((element, index) => previousIndex.set(element, index))
      leavingRemovals.sort(
        (a, b) => (previousIndex.get(b.element) ?? -1) - (previousIndex.get(a.element) ?? -1),
      )
      const insertedSnapshots = new Map<HTMLElement, HTMLElement>()
      const resolveLeaveAnchor = (
        element: HTMLElement,
        removalParent: ParentNode,
        before: Node | null,
      ): Node | null => {
        const index = previousIndex.get(element)
        if (index !== undefined) {
          for (let i = index + 1; i < previousOrder.length; i++) {
            const next = previousOrder[i]
            if (next.parentNode === removalParent && isAtOrBeforeAnchor(next, removalParent)) {
              return next
            }
            const nextSnapshot = insertedSnapshots.get(next)
            if (nextSnapshot != null && nextSnapshot.parentNode === removalParent) {
              return nextSnapshot
            }
          }
        }
        if (before != null && isAtOrBeforeAnchor(before, removalParent)) {
          return before
        }
        return anchor.parentNode === removalParent ? anchor : null
      }

      for (const { element, parent: removalParent, before } of leavingRemovals) {
        const snapshot = snapshots.get(element)
        if (!snapshot) continue
        stripTransientState(snapshot, element)
        enterPhases.get(element)?.cancel()
        movePhases.get(element)?.cancel()
        leaving.add(snapshot)
        leavingSnapshots.add(snapshot)
        const previousPosition = positions.get(element)
        if (previousPosition != null) {
          snapshot.style.top = `${previousPosition.offsetTop}px`
          snapshot.style.left = `${previousPosition.offsetLeft}px`
        }
        const insertAnchor = resolveLeaveAnchor(element, removalParent, before)
        insertBefore(removalParent, snapshot, insertAnchor)
        insertedSnapshots.set(element, snapshot)
        track(snapshot, 'leave', () => {
          snapshot.remove()
          commitFragment(anchor)
          leavingSnapshots.delete(snapshot)
          queueMicrotask(() => leaving.delete(snapshot))
        })
      }
      if (leavingRemovals.length) commitFragment(anchor)
      const nextPositions = new Map<
        HTMLElement,
        { left: number; top: number; offsetLeft: number; offsetTop: number }
      >()
      for (const element of current) {
        const nextPosition = measurePosition(element)
        const previousPosition = positions.get(element)
        if (previousPosition != null) {
          const deltaX = previousPosition.left - nextPosition.left
          const deltaY = previousPosition.top - nextPosition.top
          if (deltaX !== 0 || deltaY !== 0) trackMove(element, deltaX, deltaY)
        }
        nextPositions.set(element, nextPosition)
      }
      positions = nextPositions
      previousOrder = current
      snapshots = new Map(current.map(element => [element, cloneSnapshot(element)]))
    })
    observer.observe(parent, { childList: true })
  }
  const root = _$compiledRoot(parent => {
    if (parent == null) throw new Error('[rue] compiled TransitionGroup requires a parent')
    props = untrack(readProps)
    const owner = getCurrentOwner()!
    deactivated = isOwnerDeactivated(owner)
    start = createComment('rue:transition-group:start')
    appendChild(parent, start)
    anchor = createComment('rue:compiled-transition-group')
    if (props.tag != null) {
      const element = resumeElement(
        'transition:' + props.tag,
        createElement,
        props.tag,
        parent ?? undefined,
      )
      appendChild(parent, element)
      appendChild(element, anchor)
      group = element
      block = mountSlot(props.children, targetBefore(anchor), owner)
    } else {
      appendChild(parent, anchor)
      group = parent
      block = mountSlot(props.children, targetBefore(anchor), owner)
    }
    effect(() => {
      props = readProps()
    })
    const cancelActiveTransitions = () => {
      for (const phase of phases) phase.cancel()
      phases.clear()
      for (const snapshot of leavingSnapshots) {
        snapshot.remove()
        leaving.delete(snapshot)
      }
      leavingSnapshots.clear()
    }
    registerOwnerLifecycle('deactivated', () => {
      deactivated = true
      observer?.takeRecords()
      observer?.disconnect()
      observer = undefined
      cancelActiveTransitions()
      snapshots.clear()
      previousOrder = []
      positions.clear()
      if (anchor?.parentNode) commitFragment(anchor)
    })
    registerOwnerLifecycle('activated', () => {
      if (!deactivated || disposed) return
      deactivated = false
      if (props.tag == null && anchor.parentNode != null) {
        group = anchor.parentNode
      }
      capturePositions()
      if (group != null && group.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
        observer?.disconnect()
        observe(group)
      }
    })
    if (!deactivated) {
      observe(group)
      capturePositions()
    }
    queueMicrotask(() => {
      if (disposed || deactivated) return
      // A tagless group can be mounted through a fragment that has since been drained.
      if (props.tag == null && anchor.parentNode != null && anchor.parentNode !== group) {
        observer?.disconnect()
        group = anchor.parentNode
        observe(group)
      }
      capturePositions()
    })
    if (props.appear === true) {
      queueMicrotask(() => {
        if (disposed || deactivated) return
        for (const element of currentElements()) {
          track(element, 'enter')
        }
      })
    }
    onOwnerCleanup(() => {
      disposed = true
      observer?.disconnect()
      cancelActiveTransitions()
      snapshots.clear()
      previousOrder = []
      positions.clear()
      block?.dispose()
      block = undefined
    })
    return [start, props.tag != null ? (group as Node) : anchor]
  })
  return root
}
