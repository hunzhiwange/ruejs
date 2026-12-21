// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { mountCompiledFixture } from './compiled-component-test-utils'

afterEach(() => {
  setReactiveScheduling('frame')
  document.body.replaceChildren()
})

const leaf = (key: string, path: string) =>
  `<li key={${key}}><Editor /><button onClick={() => calls.push([${path}])}>{[${path}].join('/')}</button></li>`

const expressions = `(group, g) => <section key={group.id}>
  {group.rows.map((row, r) => <ul key={row.id}>
    {row.options.map((option, i) => ${leaf('option.id', 'group.id, g, row.id, r, option.id, i, option.label')})}
  </ul>)}
</section>`

const blocks = (shadow: boolean) => `(group, ${shadow ? 'index' : 'gi'}) => {
  const { id: groupId, rows } = group
  const g = ${shadow ? 'index' : 'gi'}
  return <section key={groupId}>{rows.map((row, ${shadow ? 'index' : 'ri'}) => {
    const { id: rowId, options } = row
    const r = ${shadow ? 'index' : 'ri'}
    return <ul key={rowId}>{options.map((option, index) => {
      const { id: optionId, label } = option
      return ${leaf('optionId', 'groupId, g, rowId, r, optionId, index, label')}
    })}</ul>
  })}</section>
}`

const shadowedItems = `(item, g) => {
  const groupId = item.id
  return <section key={groupId}>{item.rows.map((item, r) => {
    const rowId = item.id
    return <ul key={rowId}>{item.options.map((item, i) =>
      ${leaf('item.id', 'groupId, g, rowId, r, item.id, i, item.label')}
    )}</ul>
  })}</section>
}`

const renamed = `({id: groupId, rows}, g) => <section key={groupId}>
  {rows.map(({id: rowId, options}, r) => <ul key={rowId}>
    {options.map(({id: optionId, label}, i) => ${leaf('optionId', 'groupId, g, rowId, r, optionId, i, label')})}
  </ul>)}
</section>`

const row = (id: string) => ({ id, options: ['x', 'y'].map(id => ({ id, label: id })) })
const group = (id: string) => ({ id, rows: [row('1'), row('2')] })

it.each([
  ['expression', expressions],
  ['renamed parameters', renamed],
  ['block destructuring', blocks(false)],
  ['shadowed item', shadowedItems],
  ['shadowed index', blocks(true)],
])('preserves local keys and current paths with %s', async (_, callback) => {
  const {
    exports: app,
    host,
    flush,
    dispose,
  } = mountCompiledFixture(`
    import { signal, onScopeDispose } from '@rue-js/rue'
    export const groups = signal([])
    export const calls = []
    export const disposed = []
    let serial = 0
    function Editor() {
      const token = ++serial
      const edits = signal(0)
      onScopeDispose(() => disposed.push(token))
      return <input data-token={token} data-edits={edits.get()} onInput={() => edits.update(n => n + 1)} />
    }
    export function View() {
      return <main>{groups.get().map(${callback})}</main>
    }
  `)

  let previous = new Map<string, Element>()
  const released: number[] = []
  const counts = new Map<number, number>()
  const render = async (step: string, groups: ReturnType<typeof group>[]) => {
    app.groups.set(groups)
    await flush()
    const current = new Map<string, Element>()
    const keep = (path: string, node: Element) => {
      const old = previous.get(path)
      if (old) expect(node, step + ' ' + path).toBe(old)
      current.set(path, node)
    }
    const sections = host.querySelectorAll('section')
    expect(sections, step).toHaveLength(groups.length)
    groups.forEach((group, g) => {
      const section = sections[g]!
      keep(group.id, section)
      const lists = section.querySelectorAll('ul')
      expect(lists, step).toHaveLength(group.rows.length)
      group.rows.forEach((row, r) => {
        const list = lists[r]!
        const parent = group.id + '/' + row.id
        keep(parent, list)
        const items = list.querySelectorAll('li')
        expect(items, step).toHaveLength(row.options.length)
        row.options.forEach((option, i) => {
          const item = items[i]!
          const key = parent + '/' + option.id
          const path = [group.id, g, row.id, r, option.id, i, option.label]
          const button = item.querySelector('button')!
          expect(button.textContent, step).toBe(path.join('/'))
          button.click()
          expect(app.calls.splice(0), step).toEqual([path])
          keep(key, item)
          keep(key + '/button', button)
          const input = item.querySelector('input')!
          const inputKey = key + '/input'
          keep(inputKey, input)
          const token = Number(input.dataset.token)
          expect(counts.has(token), step).toBe(previous.has(inputKey))
          const count = counts.get(token) ?? 0
          expect(input.value, step).toBe(count ? `${token}-${count}` : '')
          expect(input.dataset.edits, step).toBe(String(count))
          input.value = `${token}-${count + 1}`
          input.dispatchEvent(new Event('input', { bubbles: true }))
          counts.set(token, count + 1)
        })
      })
    })
    await flush()
    for (const input of Array.from(host.querySelectorAll('input'))) {
      expect(Number(input.dataset.edits), step).toBe(counts.get(Number(input.dataset.token)))
    }
    for (const [key, node] of previous) {
      if (!current.has(key) && node instanceof HTMLInputElement) {
        expect(host.contains(node), step).toBe(false)
        released.push(Number(node.dataset.token))
      }
    }
    expect([...app.disposed].sort(), step).toEqual(released.sort())
    previous = current
  }

  try {
    const a = group('a')
    const b = group('b')
    await render('initial', [a, b])
    await render('outer swap', [b, a])
    const one = a.rows[0]!
    const two = a.rows[1]!
    await render('inner swap', [b, { ...a, rows: [two, one] }])
    const reversed = { ...two, options: [...two.options].reverse() }
    await render('leaf swap', [b, { ...a, rows: [reversed, one] }])
    const added = row('3')
    await render('insert', [b, { ...a, rows: [reversed, added, one] }])
    const filtered = { ...reversed, options: reversed.options.slice(1) }
    await render('filter', [b, { ...a, rows: [filtered, added, one] }])
    const updated = { ...filtered, options: [{ id: 'x', label: 'changed' }] }
    await render('same key', [b, { ...a, rows: [updated, added, one] }])
    await render('change parent', [
      { ...b, rows: [...b.rows, added] },
      { ...a, rows: [updated, one] },
    ])
    await render('clear', [])
    await render('restore', [a, b])
  } finally {
    dispose()
    app.groups.dispose()
  }
  expect([...app.disposed].sort()).toEqual([...counts.keys()].sort())
})
