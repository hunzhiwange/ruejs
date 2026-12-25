// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { _$transitionGroup } from '../src/compiler-runtime/builtins/transition-group'
import { _$compiledFragmentRef } from '../src/compiler-runtime/fragment-ref'
import { createCompiledBlock } from '../src/compiler-runtime/mount'
import type { BlockFactory } from '../src/compiler-runtime/block-factory'
import { renderEffect, setReactiveScheduling, signal } from '../src/runtime-core/compiled'

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

const createKeyedItemsSlot = (
  items: { get: () => readonly string[] },
  tag: 'div' | 'li' = 'div',
  onCreateElement?: (id: string, element: HTMLElement) => void,
): BlockFactory => {
  return (target, _props, owner) => {
    const start = document.createComment('list:start')
    const end = document.createComment('list:end')
    target.parent.insertBefore(start, target.before)
    target.parent.insertBefore(end, target.before)
    const nodes = new Map<string, HTMLElement>()
    renderEffect(() => {
      const nextIds = items.get()
      const nextSet = new Set(nextIds)
      for (const [id, el] of Array.from(nodes)) {
        if (!nextSet.has(id)) {
          el.remove()
          nodes.delete(id)
        }
      }
      let cursor: Node = end
      for (let i = nextIds.length - 1; i >= 0; i--) {
        const id = nextIds[i]
        let el = nodes.get(id)
        if (!el) {
          el = document.createElement(tag)
          el.dataset.key = id
          el.textContent = id
          onCreateElement?.(id, el)
          nodes.set(id, el)
        }
        if (el.nextSibling !== cursor) {
          end.parentNode!.insertBefore(el, cursor)
        }
        cursor = el
      }
    })
    return createCompiledBlock(target, owner, { first: start, last: end }, () => {
      for (const el of nodes.values()) el.remove()
      nodes.clear()
    })
  }
}

const findAnchor = (parent: ParentNode): Comment => {
  const anchor = Array.from(parent.childNodes).find(
    (node): node is Comment =>
      node.nodeType === Node.COMMENT_NODE && node.textContent === 'rue:compiled-transition-group',
  )
  if (!anchor) throw new Error('TransitionGroup anchor comment not found')
  return anchor
}

const defineOffset = (element: HTMLElement, left: number, top: number) => {
  Object.defineProperty(element, 'offsetLeft', { configurable: true, value: left })
  Object.defineProperty(element, 'offsetTop', { configurable: true, value: top })
}

describe('TransitionGroup batched leave anchor bounds and snapshot isolation', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    document.body.innerHTML = ''
    setReactiveScheduling('frame')
  })

  it('keeps batched leaving snapshots inside TransitionGroup anchor boundary and Fragment ref', async () => {
    vi.useFakeTimers()
    setReactiveScheduling('sync')

    const offsets: Record<string, { left: number; top: number }> = {
      a: { left: 12, top: 10 },
      b: { left: 24, top: 40 },
      c: { left: 36, top: 70 },
      d: { left: 48, top: 100 },
    }

    // 1. Tagless TransitionGroup inside Fragment ref with a trailing sibling <footer>
    const host = document.createElement('section')
    document.body.appendChild(host)
    const items = signal(['a', 'b', 'c'])
    const fragmentRef: { current: readonly Element[] | null } = { current: null }
    const footer = document.createElement('footer')
    footer.textContent = 'tail'

    const taglessRoot = _$compiledFragmentRef(fragmentRef, parent => {
      const group = _$transitionGroup(() => ({
        name: 'rows',
        duration: 40,
        children: createKeyedItemsSlot(items, 'div', (id, el) => {
          const pos = offsets[id]
          if (pos) defineOffset(el, pos.left, pos.top)
        }),
      }))
      group.__rue_compiled_mount(parent)
      parent.appendChild(footer)
    })
    taglessRoot.__rue_compiled_mount(host)
    await flush()

    // Batch remove ['a', 'b'] while keeping ['c']
    items.set(['c'])
    await flush()

    const anchor = findAnchor(host)
    const childNodes = Array.from(host.childNodes)
    const anchorIndex = childNodes.indexOf(anchor)
    const footerIndex = childNodes.indexOf(footer)
    const snapA = host.querySelector<HTMLElement>('[data-key="a"]')!
    const snapB = host.querySelector<HTMLElement>('[data-key="b"]')!
    const itemC = host.querySelector<HTMLElement>('[data-key="c"]')!

    expect(snapA).toBeTruthy()
    expect(snapB).toBeTruthy()
    expect(snapA.classList.contains('rows-leave-active')).toBe(true)
    expect(snapB.classList.contains('rows-leave-active')).toBe(true)
    expect(childNodes.indexOf(snapA)).toBeLessThan(childNodes.indexOf(snapB))
    expect(childNodes.indexOf(snapB)).toBeLessThan(childNodes.indexOf(itemC))
    expect(childNodes.indexOf(itemC)).toBeLessThan(anchorIndex)
    expect(anchorIndex).toBeLessThan(footerIndex)
    expect(snapA.style.top).toBe('10px')
    expect(snapA.style.left).toBe('12px')
    expect(snapB.style.top).toBe('40px')
    expect(snapB.style.left).toBe('24px')
    expect(fragmentRef.current).toEqual([snapA, snapB, itemC, footer])

    vi.advanceTimersByTime(50)
    await flush()
    expect(Array.from(host.children)).toEqual([itemC, footer])
    expect(fragmentRef.current).toEqual([itemC, footer])

    // Clear all remaining items in a batch
    items.set(['c', 'd'])
    await flush()
    vi.advanceTimersByTime(50)
    await flush()

    items.set([])
    await flush()

    const afterClearNodes = Array.from(host.childNodes)
    const clearAnchorIndex = afterClearNodes.indexOf(anchor)
    const clearFooterIndex = afterClearNodes.indexOf(footer)
    const snapC = host.querySelector<HTMLElement>('[data-key="c"]')!
    const snapD = host.querySelector<HTMLElement>('[data-key="d"]')!

    expect(snapC).toBeTruthy()
    expect(snapD).toBeTruthy()
    expect(afterClearNodes.indexOf(snapC)).toBeLessThan(afterClearNodes.indexOf(snapD))
    expect(afterClearNodes.indexOf(snapD)).toBeLessThan(clearAnchorIndex)
    expect(clearAnchorIndex).toBeLessThan(clearFooterIndex)
    expect(fragmentRef.current).toEqual([snapC, snapD, footer])

    vi.advanceTimersByTime(50)
    await flush()
    taglessRoot.dispose()

    // 2. Tagged TransitionGroup (tag="ul")
    const taggedHost = document.createElement('div')
    document.body.appendChild(taggedHost)
    const taggedItems = signal(['a', 'b', 'c'])
    const taggedRoot = _$transitionGroup(() => ({
      tag: 'ul',
      name: 'list',
      duration: 40,
      children: createKeyedItemsSlot(taggedItems, 'li', (id, el) => {
        const pos = offsets[id]
        if (pos) defineOffset(el, pos.left, pos.top)
      }),
    }))
    taggedRoot.__rue_compiled_mount(taggedHost)
    await flush()

    taggedItems.set(['c'])
    await flush()

    const ul = taggedHost.querySelector('ul')!
    const ulAnchor = findAnchor(ul)
    const ulNodes = Array.from(ul.childNodes)
    const ulAnchorIndex = ulNodes.indexOf(ulAnchor)
    const liSnapA = ul.querySelector<HTMLElement>('[data-key="a"]')!
    const liSnapB = ul.querySelector<HTMLElement>('[data-key="b"]')!
    const liC = ul.querySelector<HTMLElement>('[data-key="c"]')!

    expect(ulNodes.indexOf(liSnapA)).toBeLessThan(ulNodes.indexOf(liSnapB))
    expect(ulNodes.indexOf(liSnapB)).toBeLessThan(ulNodes.indexOf(liC))
    expect(ulNodes.indexOf(liC)).toBeLessThan(ulAnchorIndex)
    expect(liSnapA.style.top).toBe('10px')
    expect(liSnapA.style.left).toBe('12px')
    expect(liSnapB.style.top).toBe('40px')
    expect(liSnapB.style.left).toBe('24px')

    vi.advanceTimersByTime(50)
    await flush()
    taggedRoot.dispose()
  })

  it('strips transient enter and move classes from leaving snapshots when interrupted mid-transition', async () => {
    vi.useFakeTimers()
    setReactiveScheduling('sync')

    const host = document.createElement('div')
    document.body.appendChild(host)
    const items = signal(['a'])
    const afterEnter: string[] = []
    const enterCancelled: string[] = []

    const mountRect = (element: HTMLElement) => {
      element.getBoundingClientRect = () => {
        const siblings = element.parentElement ? Array.from(element.parentElement.children) : []
        const index = Math.max(0, siblings.indexOf(element))
        return {
          x: index * 10,
          y: index * 40,
          left: index * 10,
          top: index * 40,
          right: index * 10 + 100,
          bottom: index * 40 + 30,
          width: 100,
          height: 30,
          toJSON: () => ({}),
        } as DOMRect
      }
    }

    const root = _$transitionGroup(() => ({
      tag: 'ul',
      name: 'rue',
      duration: 100,
      onAfterEnter: el => afterEnter.push(el.dataset.key ?? ''),
      onEnterCancelled: el => enterCancelled.push(el.dataset.key ?? ''),
      children: createKeyedItemsSlot(items, 'li', (_id, el) => {
        el.style.transform = 'scale(1)'
        el.style.transition = 'opacity 100ms'
        mountRect(el)
      }),
    }))
    root.__rue_compiled_mount(host)
    await flush()

    // 1. Add 'b' and remove it while still in enter transition
    items.set(['a', 'b'])
    await flush()
    const liveB = host.querySelector<HTMLElement>('[data-key="b"]')!
    expect(liveB.classList.contains('rue-enter-active')).toBe(true)

    vi.advanceTimersByTime(20)
    items.set(['a'])
    await flush()

    const leaveSnapB = host.querySelector<HTMLElement>('[data-key="b"]')!
    expect(leaveSnapB).toBeTruthy()
    expect(leaveSnapB.classList.contains('rue-leave-active')).toBe(true)
    expect(leaveSnapB.classList.contains('rue-enter-from')).toBe(false)
    expect(leaveSnapB.classList.contains('rue-enter-active')).toBe(false)
    expect(leaveSnapB.classList.contains('rue-enter-to')).toBe(false)
    expect(leaveSnapB.classList.contains('rue-move')).toBe(false)
    expect(enterCancelled).toEqual(['b'])

    vi.advanceTimersByTime(120)
    await flush()
    expect(afterEnter).toEqual([])
    expect(host.querySelector('[data-key="b"]')).toBeNull()

    // 2. Add 'c', let enter finish, reorder to trigger FLIP move, then remove mid-move
    items.set(['a', 'c'])
    await flush()
    vi.advanceTimersByTime(120)
    await flush()

    items.set(['c', 'a'])
    await flush()
    const movingA = host.querySelector<HTMLElement>('[data-key="a"]')!
    expect(movingA.classList.contains('rue-move')).toBe(true)

    vi.advanceTimersByTime(20)
    items.set(['c'])
    await flush()

    const leaveSnapA = host.querySelector<HTMLElement>('[data-key="a"]')!
    expect(leaveSnapA).toBeTruthy()
    expect(leaveSnapA.classList.contains('rue-leave-active')).toBe(true)
    expect(leaveSnapA.classList.contains('rue-move')).toBe(false)
    expect(leaveSnapA.classList.contains('rue-enter-from')).toBe(false)
    expect(leaveSnapA.classList.contains('rue-enter-active')).toBe(false)
    expect(leaveSnapA.classList.contains('rue-enter-to')).toBe(false)
    expect(leaveSnapA.style.transform).toBe('scale(1)')
    expect(leaveSnapA.style.transition).toBe('opacity 100ms')

    vi.advanceTimersByTime(120)
    await flush()
    root.dispose()
  })

  it('skips full snapshot cloning on descendant characterData or inner mutations', async () => {
    vi.useFakeTimers()
    setReactiveScheduling('sync')

    const host = document.createElement('div')
    document.body.appendChild(host)
    const items = signal(['a', 'b', 'c'])
    const footer = document.createElement('footer')
    footer.textContent = 'outside'

    const root = _$compiledFragmentRef(null, parent => {
      const group = _$transitionGroup(() => ({
        name: 'rows',
        duration: 40,
        children: createKeyedItemsSlot(items, 'div', (id, el) => {
          el.textContent = ''
          const label = document.createElement('span')
          label.textContent = `label-${id}`
          const input = document.createElement('input')
          input.value = `val-${id}`
          el.append(label, input)
        }),
      }))
      group.__rue_compiled_mount(parent)
      parent.appendChild(footer)
    })
    root.__rue_compiled_mount(host)
    await flush()

    const cloneSpy = vi.spyOn(HTMLElement.prototype, 'cloneNode')

    const itemA = host.querySelector<HTMLElement>('[data-key="a"]')!
    const labelA = itemA.querySelector('span')!
    const inputA = itemA.querySelector('input')!

    // Descendant text characterData mutation
    ;(labelA.firstChild as Text).data = 'label-a-updated'
    // Descendant inner element add/remove mutation
    const badge = document.createElement('em')
    badge.textContent = 'new'
    itemA.appendChild(badge)
    badge.remove()
    // Descendant input mutation
    inputA.value = 'typed-value'
    inputA.setAttribute('value', 'typed-value')
    // Unrelated outside sibling mutation in tagless container
    footer.textContent = 'outside-updated'
    const unrelated = document.createElement('aside')
    host.appendChild(unrelated)
    unrelated.remove()

    await flush()
    expect(cloneSpy).not.toHaveBeenCalled()

    // Real top-level list removal still works properly
    items.set(['a', 'b'])
    await flush()
    expect(host.querySelectorAll('.rows-leave-active')).toHaveLength(1)

    vi.advanceTimersByTime(50)
    await flush()
    root.dispose()
  })
})
