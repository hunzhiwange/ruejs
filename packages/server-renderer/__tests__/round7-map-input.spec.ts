// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const source = `export { nextTick } from '@rue-js/rue'
export const View = props => <ul>{props.rows.map((row, i) => <li>{i}</li>)}</ul>
export const Keyed = props => <ul>{props.read(props.rows).map((row, i, items) =>
  <li key={items[i].id}>{items[i] === row ? items.length - i : 'wrong row'}</li>
)}</ul>`
const server = compileNodePlan(source, 'server')
const client = compileNodePlan(source, 'hydrate')

async function claim(rows: unknown[], expected: string, view: 'View' | 'Keyed' = 'View') {
  const read = vi.fn((items: unknown[]) => items)
  const props = { rows, read }
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server[view], { props })
  expect(host.textContent).toBe(expected)
  const nodes = [...host.querySelectorAll('li')]
  const root = client.hydrateRoot(host, client[view], { props })
  await root.ready
  expect(host.textContent).toBe(expected)
  nodes.forEach((node, i) => expect(host.querySelectorAll('li')[i]).toBe(node))
  return {
    host,
    nodes,
    read,
    root,
    async update(rows: unknown[]) {
      root.updateProps({ rows, read })
      await client.nextTick()
    },
  }
}

it.each([
  ['Y21', Object.assign(Array(4), { 1: 'a' }), '1'],
  ['Y23', Object.assign(Array(4), { 0: 'a', 3: 'b' }), '03'],
  ['Y24', [undefined, 'a', undefined], '012'],
  ['empty', [], ''],
  ['holes', Array(3), ''],
] as const)(
  '%s preserves present indices during claim, fill and clear',
  async (_, rows, expected) => {
    const { host, nodes, root, update } = await claim(rows.slice(), expected)
    try {
      await update(['a', 'b', 'c', 'd'])
      expect(host.textContent).toBe('0123')
      nodes.forEach(node =>
        expect(host.querySelectorAll('li')[Number(node.textContent)]).toBe(node),
      )
      await update([])
      expect(host.querySelector('li')).toBeNull()
    } finally {
      root.unmount()
    }
  },
)

it('Y20 reads the current array in keys and retained rows once per source evaluation', async () => {
  const a = { id: 'a' }
  const b = { id: 'b' }
  const { host, nodes, root, read, update } = await claim([a, b], '21', 'Keyed')
  try {
    expect(read).toHaveBeenCalledTimes(2)
    await update([a, b, { id: 'c' }])
    expect(read).toHaveBeenCalledTimes(3)
    expect(host.textContent).toBe('321')
    expect(host.querySelector('li')).toBe(nodes[0])
    await update(Object.assign(Array(5), { 1: b, 4: a }))
    expect(host.textContent).toBe('41')
    expect(host.querySelector('li')).toBe(nodes[1])
    expect(host.querySelectorAll('li')[1]).toBe(nodes[0])
  } finally {
    root.unmount()
  }
})

it('Y23 rejects a real duplicate at its source index', async () => {
  const row = { id: 'a' }
  const props = {
    rows: Object.assign(Array(5), { 1: row, 4: row }),
    read: (items: unknown[]) => items,
  }
  await expect(server.renderToString(server.Keyed, { props })).rejects.toThrow(
    /duplicate list key.*\/4/,
  )
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.Keyed, {
    props: { ...props, rows: Object.assign(Array(5), { 1: row, 4: { id: 'b' } }) },
  })
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    expect(() => client.hydrateRoot(host, client.Keyed, { props })).toThrow(
      /duplicate list key.*\/4$/,
    )
  } finally {
    report.mockRestore()
  }
})
