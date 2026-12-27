// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { mountCompiledFixture } from './compiled-component-test-utils'

afterEach(() => {
  setReactiveScheduling('frame')
  document.body.replaceChildren()
})

it('Y20 mounts the source array in keys and row expressions', () => {
  const rows = [{ id: 'a' }, { id: 'b' }]
  const read = vi.fn((items: typeof rows) => items)
  const fixture = mountCompiledFixture(
    `
    export const View = props => <ul>{props.read(props.rows).map((row, i, items) =>
      <li key={items[i].id}>{items[i] === row ? items.length - i : 'wrong row'}</li>
    )}</ul>`,
    { props: { rows, read } },
  )
  try {
    expect(fixture.host.textContent).toBe('21')
    expect(read).toHaveBeenCalledTimes(1)
  } finally {
    fixture.dispose()
  }
})

it('Y20 keeps the latest array, item and index on retained nodes and clicks', async () => {
  const {
    host,
    exports: app,
    flush,
    dispose,
  } = mountCompiledFixture(`
    import { signal } from '@rue-js/rue'
    export const rows = signal([])
    export const calls = []
    export const reads = []
    const read = value => { reads.push(value); return value }
    const items = ['outer']
    export const View = () => <ul title={items[0]}>{read(rows.get()).map((row, i, items) =>
      <li key={items[i].id} onClick={() => calls.push([items, row, i, [1].map(items => items + 1)[0]])}>
        {items[i] === row ? items.length - i : 'wrong row'}
      </li>
    )}</ul>`)
  const a = { id: 'a' }
  const b = { id: 'b' }
  const next = { id: 'a' }
  const c = { id: 'c' }
  const nodes = new Map<string, HTMLElement>()
  try {
    expect(host.querySelector('ul')?.title).toBe('outer')
    let reads = 1
    for (const rows of [
      [a, b],
      [next, b],
      [next, b, c],
      [c, b, next],
      [c, b, next],
      [b, next],
    ]) {
      app.rows.set(rows)
      await flush()
      expect(app.reads).toHaveLength(++reads)
      expect(host.textContent).toBe(rows.map((_, i, items) => items.length - i).join(''))
      const current = host.querySelectorAll('li')
      expect(current).toHaveLength(rows.length)
      rows.forEach((row, i) => {
        const node = current[i]!
        if (nodes.has(row.id)) expect(node).toBe(nodes.get(row.id))
        nodes.set(row.id, node)
        node.click()
        const call = app.calls.pop()
        expect(call[0]).toBe(rows)
        expect(call[1]).toBe(row)
        expect(call.slice(2)).toEqual([i, 2])
      })
    }
  } finally {
    dispose()
  }
})

it('Y20 counts only the filtered source in the list guide example', () => {
  const fixture = mountCompiledFixture(`
    const items = { value: [
      { id: 1, message: 'A', visible: false },
      { id: 2, message: 'B', visible: true }
    ] }
    export const View = () => <ul>
      {items.value.filter(item => item.visible).map((item, index, visible) => (
        <li key={item.id}>
          {item.message}（第 {index + 1} 项，共 {visible.length} 项）
        </li>
      ))}
    </ul>`)
  try {
    expect(fixture.host.textContent).toBe('B（第 1 项，共 1 项）')
  } finally {
    fixture.dispose()
  }
})
