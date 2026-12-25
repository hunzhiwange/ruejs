// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { _$compiledRoot } from '../src/compiler-runtime/block'
import {
  _$compiledValueFactory,
  _$mountCompiledSlotAt,
} from '../src/compiler-runtime/block-factory'
import {
  _$disposeCompiledKeyedRows,
  _$mountCompiledKeyedRow,
  _$reconcileKeyed,
  type CompactCompiledKeyedRow,
} from '../src/compiler-runtime/compact-keyed-list'
import { _$keepAlive } from '../src/compiler-runtime/builtins/keep-alive'
import { _$teleport } from '../src/compiler-runtime/builtins/teleport'
import { moveCompiledBlock } from '../src/compiler-runtime/mount'
import {
  createOwner,
  onOwnerCleanup,
  setReactiveScheduling,
  signal,
} from '../src/runtime-core/compiled'

setReactiveScheduling('sync')

afterEach(() => {
  document.body.innerHTML = ''
})

const createEmptyFragment = (onCleanup?: () => void) =>
  _$compiledRoot(() => {
    if (onCleanup) onOwnerCleanup(onCleanup)
    return [null, null]
  })

const createSpanFragment = (text: string, onCleanup?: () => void) =>
  _$compiledRoot(parent => {
    if (onCleanup) onOwnerCleanup(onCleanup)
    const span = document.createElement('span')
    span.textContent = text
    parent?.appendChild(span)
    return [span, span]
  })

describe('_$compiledValueFactory empty BlockRecord anchor guarantee', () => {
  it('creates empty-slot anchor when value factory mounts an empty BlockRecord or array of empty roots', () => {
    const cleanups: string[] = []
    const parent = document.createElement('div')
    const tail = document.createComment('tail')
    parent.appendChild(tail)

    const singleBlock = _$compiledValueFactory(createEmptyFragment(() => cleanups.push('single')))(
      { parent, before: tail },
      {},
      createOwner(),
    )

    expect(singleBlock.first).not.toBeNull()
    expect(singleBlock.last).not.toBeNull()
    expect(singleBlock.first).toBe(singleBlock.last)
    expect(singleBlock.first.nodeType).toBe(Node.COMMENT_NODE)
    expect(singleBlock.first.nodeValue).toBe('rue:empty-slot')
    expect(singleBlock.first.parentNode).toBe(parent)
    expect(singleBlock.first.nextSibling).toBe(tail)

    const movedParent = document.createElement('section')
    moveCompiledBlock(singleBlock, { parent: movedParent, before: null })
    expect(singleBlock.first.parentNode).toBe(movedParent)
    expect(parent.childNodes).toHaveLength(1)
    expect(parent.firstChild).toBe(tail)

    singleBlock.dispose()
    expect(cleanups).toEqual(['single'])
    expect(movedParent.childNodes).toHaveLength(0)

    const nestedArrayBlock = _$compiledValueFactory([
      createEmptyFragment(() => cleanups.push('first')),
      null,
      false,
      [undefined, createEmptyFragment(() => cleanups.push('second'))],
    ])({ parent, before: tail }, {}, createOwner())

    expect(nestedArrayBlock.first).not.toBeNull()
    expect(nestedArrayBlock.last).not.toBeNull()
    expect(nestedArrayBlock.first).toBe(nestedArrayBlock.last)
    expect(nestedArrayBlock.first.nodeType).toBe(Node.COMMENT_NODE)
    expect(nestedArrayBlock.first.nodeValue).toBe('rue:empty-slot')
    expect(parent.childNodes).toHaveLength(2)
    expect(parent.firstChild).toBe(nestedArrayBlock.first)

    nestedArrayBlock.dispose()
    expect(cleanups).toEqual(['single', 'second', 'first'])
    expect(parent.childNodes).toHaveLength(1)
    expect(parent.firstChild).toBe(tail)
  })

  it('reconciles keyed list and moves Teleport block safely when opaque slot helper returns empty fragment', () => {
    const cleanups: string[] = []
    const listParent = document.createElement('div')
    const listAnchor = document.createComment('list-end')
    listParent.appendChild(listAnchor)

    type RowItem = { id: string; text: string | null }
    const renderOpaqueRow = (item: RowItem) =>
      item.text == null
        ? createEmptyFragment(() => cleanups.push(`row:${item.id}`))
        : createSpanFragment(item.text, () => cleanups.push(`row:${item.id}`))

    let rows: CompactCompiledKeyedRow<RowItem, string>[] = []
    const mountRow = (
      item: RowItem,
      _index: number,
      target?: { parent: ParentNode; before: Node | null; batch?: true },
    ) => {
      const currentItem = signal(item)
      const row = _$mountCompiledKeyedRow<RowItem>(
        (mountTarget, _props, owner) => {
          const initial = currentItem.get()
          return _$compiledValueFactory(renderOpaqueRow(initial))(mountTarget, {}, owner)
        },
        next => currentItem.set(next),
        undefined,
        target,
      )
      return row
    }

    rows = _$reconcileKeyed(
      listParent,
      listAnchor,
      rows,
      [
        { id: 'a', text: '1' },
        { id: 'b', text: null },
      ],
      item => item.id,
      mountRow,
    )

    // Reorder rows with an empty-fragment row in place
    rows = _$reconcileKeyed(
      listParent,
      listAnchor,
      rows,
      [
        { id: 'b', text: null },
        { id: 'a', text: '1' },
      ],
      item => item.id,
      mountRow,
    )
    expect(rows[0].node).not.toBeNull()
    expect(rows[0].node.nodeType).toBe(Node.COMMENT_NODE)
    expect(rows[0].node.nodeValue).toBe('rue:empty-slot')
    expect(listParent.childNodes[0].nodeType).toBe(Node.COMMENT_NODE)
    expect(listParent.childNodes[0].nodeValue).toBe('rue:empty-slot')
    expect((listParent.childNodes[1] as HTMLElement).outerHTML).toBe('<span>1</span>')

    // Replace non-empty row with empty fragment and switch back dynamically inside slot
    const dynamicHost = document.createElement('div')
    const dynamicAnchor = document.createComment('slot-end')
    dynamicHost.appendChild(dynamicAnchor)
    const showSpan = signal(true)
    const dynamicSlotRoot = _$compiledRoot(host => {
      const start = document.createComment('slot-start')
      const end = document.createComment('slot-end')
      host?.appendChild(start)
      host?.appendChild(end)
      _$mountCompiledSlotAt(
        { parent: host!, before: end },
        () =>
          showSpan.get()
            ? createSpanFragment('1', () => cleanups.push('dynamic:span'))
            : createEmptyFragment(() => cleanups.push('dynamic:empty')),
        () => ({}),
      )
      return [start, end]
    })
    dynamicSlotRoot.__rue_compiled_mount(dynamicHost, dynamicAnchor)
    expect(dynamicHost.querySelector('span')?.textContent).toBe('1')
    showSpan.set(false)
    expect(dynamicHost.querySelector('span')).toBeNull()
    expect(
      Array.from(dynamicHost.childNodes).some(
        node => node.nodeType === Node.COMMENT_NODE && node.nodeValue === 'rue:empty-slot',
      ),
    ).toBe(true)
    showSpan.set(true)
    expect(dynamicHost.querySelector('span')?.textContent).toBe('1')
    dynamicSlotRoot.dispose()
    expect(dynamicHost.childNodes).toHaveLength(1)
    expect(dynamicHost.firstChild).toBe(dynamicAnchor)

    // Remove empty-fragment row and remaining row cleanly
    rows = _$reconcileKeyed(
      listParent,
      listAnchor,
      rows,
      [{ id: 'a', text: '1' }],
      item => item.id,
      mountRow,
    )
    expect(cleanups).toContain('row:b')
    expect(
      Array.from(listParent.childNodes).some(
        node => node.nodeType === Node.COMMENT_NODE && node.nodeValue === 'rue:empty-slot',
      ),
    ).toBe(false)

    _$disposeCompiledKeyedRows(rows)
    rows = []
    expect(listParent.childNodes).toHaveLength(1)
    expect(listParent.firstChild).toBe(listAnchor)

    // Teleport mounting, moving across containers, and disposing an empty fragment
    const teleportHost = document.createElement('div')
    const teleportDest = document.createElement('aside')
    const disabled = signal(false)
    const teleportRoot = _$teleport(() => ({
      to: teleportDest,
      disabled: disabled.get(),
      children: _$compiledValueFactory(createEmptyFragment(() => cleanups.push('teleport:empty'))),
    }))

    teleportRoot.__rue_compiled_mount(teleportHost)
    expect(teleportDest.childNodes).toHaveLength(1)
    expect(teleportDest.firstChild?.nodeType).toBe(Node.COMMENT_NODE)
    expect(teleportDest.firstChild?.nodeValue).toBe('rue:empty-slot')

    disabled.set(true)
    expect(teleportDest.childNodes).toHaveLength(0)
    expect(
      Array.from(teleportHost.childNodes).some(
        node => node.nodeType === Node.COMMENT_NODE && node.nodeValue === 'rue:empty-slot',
      ),
    ).toBe(true)

    disabled.set(false)
    expect(teleportDest.childNodes).toHaveLength(1)
    expect(teleportDest.firstChild?.nodeValue).toBe('rue:empty-slot')

    teleportRoot.dispose()
    expect(cleanups).toContain('teleport:empty')
    expect(teleportDest.childNodes).toHaveLength(0)
    expect(teleportHost.childNodes).toHaveLength(0)
  })

  it('parks, restores, and disposes an empty fragment block inside KeepAlive', () => {
    const cleanups: string[] = []
    const host = document.createElement('div')
    const activeKey = signal<'empty' | 'filled'>('empty')

    const keepAliveRoot = _$keepAlive(() => ({
      cacheKey: activeKey.get(),
      children:
        activeKey.get() === 'empty'
          ? _$compiledValueFactory(createEmptyFragment(() => cleanups.push('keepalive:empty')))
          : _$compiledValueFactory(
              createSpanFragment('filled', () => cleanups.push('keepalive:filled')),
            ),
    }))

    keepAliveRoot.__rue_compiled_mount(host)

    activeKey.set('filled')
    expect(host.querySelector('span')?.textContent).toBe('filled')
    expect(
      Array.from(host.childNodes).some(
        node => node.nodeType === Node.COMMENT_NODE && node.nodeValue === 'rue:empty-slot',
      ),
    ).toBe(false)

    activeKey.set('empty')
    expect(host.querySelector('span')).toBeNull()
    expect(
      Array.from(host.childNodes).some(
        node => node.nodeType === Node.COMMENT_NODE && node.nodeValue === 'rue:empty-slot',
      ),
    ).toBe(true)

    keepAliveRoot.dispose()
    expect(cleanups).toContain('keepalive:empty')
    expect(cleanups).toContain('keepalive:filled')
    expect(host.childNodes).toHaveLength(0)
  })
})
