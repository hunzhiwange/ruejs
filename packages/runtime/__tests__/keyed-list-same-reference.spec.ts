// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { mountCompiledFixture } from './compiled-component-test-utils'
import {
  _$compiledListMemo,
  _$mountCompiledKeyedSingleRowDirect,
  _$reconcileKeyed,
  type CompactCompiledKeyedMount,
  type CompactCompiledKeyedRow,
} from '../src/compiled-keyed-list'
import { setReactiveScheduling } from '../src/compiler-runtime/entries/reactive'

afterEach(() => {
  document.body.replaceChildren()
  setReactiveScheduling('frame')
})

it.each(['edit', 'append', 'reorder'] as const)(
  'refreshes a shallow keyed list after %s',
  async operation => {
    const fixture = mountCompiledFixture(`
    import { shallowRef, triggerRef } from '@rue-js/rue/internal/reactive'
    const first = { id: 1, name: 'A' }
    const second = { id: 2, name: 'B' }
    const rows = shallowRef(${operation === 'reorder' ? '[first, second]' : '[first]'})
    export const clicks = []
    export function edit(operation) {
      first.name = 'X'
      if (operation === 'append') rows.value.push(second)
      if (operation === 'reorder') rows.value.reverse()
      triggerRef(rows)
    }
    export function View() {
      return <div>{rows.value.map((row, i) =>
        <button key={row.id} onClick={() => clicks.push([row.name, i])}>{row.name}</button>
      )}</div>
    }
  `)
    try {
      const original = fixture.host.querySelector('button')!
      original.focus()
      fixture.exports.edit(operation)
      await fixture.flush()
      const index = operation === 'reorder' ? 1 : 0
      expect(fixture.host.textContent).toBe({ edit: 'X', append: 'XB', reorder: 'BX' }[operation])
      expect(fixture.host.querySelectorAll('button')[index]).toBe(original)
      expect(document.activeElement).toBe(original)
      original.click()
      expect(fixture.exports.clicks).toEqual([['X', index]])
    } finally {
      fixture.dispose()
    }
  },
)

it('refreshes mutable direct rows and respects memo and primitive equality', () => {
  type Item = { id: string; label: string; version?: number } | string
  const parent = document.createElement('section')
  const first = { id: 'a', label: 'A' }
  const gated = { id: 'b', label: 'B', version: 0 }
  const items: Item[] = [first, gated, 'C']
  const key = (item: Item) => (typeof item === 'string' ? item : item.id)
  const label = (item: Item) => (typeof item === 'string' ? item : item.label)
  const patches: string[] = []
  const disposed: string[] = []
  const mount = vi.fn<CompactCompiledKeyedMount<Item>>((item, _index, target) => {
    const node = document.createElement('b')
    node.textContent = label(item)
    const memo = item === gated ? _$compiledListMemo(() => [gated.version]) : undefined
    const row = _$mountCompiledKeyedSingleRowDirect<Item>(
      () => [node, node],
      next => {
        patches.push(key(next))
        node.textContent = label(next)
      },
      memo,
      target,
    )
    return {
      ...row,
      dispose() {
        disposed.push(key(item))
        row.dispose()
      },
    }
  })
  let rows: CompactCompiledKeyedRow<Item, string>[] = []
  const update = () => {
    rows = _$reconcileKeyed(parent, null, rows, items, key, mount, false, true)
  }
  update()
  const original = rows[0].node
  first.label = 'X'
  gated.label = 'Y'
  items.push('C')
  expect(update).toThrow('duplicate key')
  expect(parent.textContent).toBe('ABC')
  expect(patches).toEqual([])
  expect(mount).toHaveBeenCalledTimes(3)
  items[3] = 'D'
  update()
  expect(parent.textContent).toBe('XBCD')
  expect(patches).toEqual(['a'])
  expect(disposed).toEqual([])
  gated.version++
  first.label = 'Z'
  items.pop()
  update()
  expect(parent.textContent).toBe('ZYC')
  expect(rows[0].node).toBe(original)
  expect(patches).toEqual(['a', 'a', 'b'])
  expect(mount).toHaveBeenCalledTimes(4)
  expect(disposed).toEqual(['D'])
})
