// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const input = '<input key={p.pick(x.id)} data-id={x.id} onClick={()=>p.hit(x.id)}/>'
const source = `export { nextTick } from '@rue-js/rue'
import { onErrorCaptured } from '@rue-js/rue'
export const Direct = p => <div>{p.rows.map(x => ${input})}</div>
export const Conditional = p => <div>{p.rows.map(x => p.show(x) ? ${input} : null)}</div>
export const And = p => <div>{p.rows.map(x => p.show(x) && ${input})}</div>
export const Boundary = p => { onErrorCaptured(p.capture); return <And {...p}/> }
export const Both = p => <div>{p.rows.map(x => x.id === 'a' ? ${input} : <input key={p.other(x.id)} data-id={x.id}/>)}</div>
export const Block = p => <div>{p.rows.map(x => { if (!p.show(x)) return null; return ${input} })}</div>
export const Typed = p => <div>{p.rows.map(x => ((p.show(x) ? (${input} as any)! : null) satisfies any))}</div>
export const Switch = p => <div>{p.rows.map(x => x.plain ? <span key={x.id}/> : ${input})}</div>
export const Mixed = p => <div>{p.rows.map((x,i) => x.plain ? <input data-id={i}/> : ${input})}</div>`
const server = compileNodePlan(source, 'server')
const client = compileNodePlan(source, 'hydrate')
const rows = (ids: string) => [...ids].map(id => ({ id }))
type Item = { id: string | number; plain?: boolean }
function fixture(items: Item[]) {
  return {
    rows: items,
    show: vi.fn((x: Item) => x.id !== '-'),
    pick: vi.fn((id: unknown) => id),
    other: vi.fn((id: unknown) => id),
    hit: vi.fn(),
    capture: vi.fn((_error: Error) => false),
  }
}
async function mount(view: string, items: Item[]) {
  const props = fixture(items)
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server[view], { props })
  document.body.append(host)
  const inputs = () => Array.from(host.querySelectorAll('input'))
  const original = inputs()
  const root = client.hydrateRoot(host, client[view], { props })
  await root.ready
  original.forEach((node, i) => expect(inputs()[i]).toBe(node))
  return {
    inputs,
    props,
    async update(next: Item[]) {
      root.updateProps({ ...props, rows: next })
      await client.nextTick()
    },
    close() {
      root.unmount()
      host.remove()
    },
  }
}

it.each(['Direct', 'Conditional', 'And', 'Both', 'Block', 'Typed'])(
  'Y01–Y06 Y27–Y29 %s retains edits through every permutation',
  async view => {
    const { inputs, props, update, close } = await mount(view, rows('abc'))
    try {
      const byId = new Map(inputs().map(node => [node.dataset.id, node]))
      for (const [id, node] of byId) node.value = 'draft-' + id
      const active = byId.get('b')!
      active.focus()
      active.setSelectionRange(1, 4, 'backward')
      for (const order of ['abc', 'acb', 'bac', 'bca', 'cab', 'cba', 'ab', 'ba']) {
        await update(rows(order))
        expect(inputs().map(node => node.dataset.id)).toEqual([...order])
        inputs().forEach((node, i) => {
          expect(node).toBe(byId.get(order[i]))
          expect(node.value).toBe('draft-' + order[i])
        })
        expect(document.activeElement).toBe(active)
        expect([active.selectionStart, active.selectionEnd, active.selectionDirection]).toEqual([
          1,
          4,
          'backward',
        ])
      }
      if (view === 'Both') {
        expect(props.pick.mock.calls.every(([id]) => id === 'a')).toBe(true)
        expect(props.other.mock.calls.every(([id]) => id !== 'a')).toBe(true)
      }
    } finally {
      close()
    }
  },
)

it.each(['Block', 'Conditional', 'And'])(
  'Y11–Y13 %s skips hidden keys and recovers after all hidden',
  async view => {
    const { inputs, props, update, close } = await mount(view, rows('-a-b'))
    try {
      expect(props.show).toHaveBeenCalledTimes(8)
      expect(props.pick.mock.calls.flat()).toEqual(['a', 'b', 'a', 'b'])
      const [a, b] = inputs()
      await update(rows('b--'))
      expect(inputs()[0]).toBe(b)
      await update(rows('ba'))
      expect(inputs()[1]).not.toBe(a)
      await update(rows('--'))
      expect(inputs()).toHaveLength(0)
      await update(rows('-b-a'))
      expect(inputs().map(node => node.dataset.id)).toEqual(['b', 'a'])
    } finally {
      close()
    }
  },
)

it('replaces a changed branch without disturbing sibling keys', async () => {
  const { inputs, update, close } = await mount('Switch', rows('ab'))
  try {
    const [a, b] = inputs()
    await update([{ id: 'a', plain: true }, { id: 'b' }])
    expect(a.isConnected).toBe(false)
    expect(inputs()).toHaveLength(1)
    expect(inputs()[0]).toBe(b)
  } finally {
    close()
  }
})

it('distinguishes position zero from numeric and string keys', async () => {
  const plain = { plain: true, id: 'plain' },
    zero = { id: 0 },
    str = { id: '0' }
  const { inputs, update, close } = await mount('Mixed', [plain, zero, str])
  try {
    const [a, b, c] = inputs()
    await update([plain, str, zero])
    expect(inputs()[0]).toBe(a)
    expect(inputs()[1]).toBe(c)
    expect(inputs()[2]).toBe(b)
    await update([zero, str])
    expect(inputs()[0]).toBe(b)
  } finally {
    close()
  }
})

it('rejects duplicate selected keys before mounting new rows and retains interaction', async () => {
  const invalid = rows('c-aa')
  await expect(server.renderToString(server.And, { props: fixture(invalid) })).rejects.toThrow(
    /duplicate list key.*\/3/,
  )
  const { inputs, props, update, close } = await mount('Boundary', rows('ab'))
  try {
    const [a, b] = inputs()
    await update(invalid)
    expect(props.capture.mock.calls[0][0].message).toMatch(/duplicate list key.*\/3/)
    expect(inputs()).toHaveLength(2)
    expect(inputs()[0]).toBe(a)
    a.click()
    expect(props.hit).toHaveBeenCalledWith('a')
    await update(rows('ba'))
    expect(inputs()[0]).toBe(b)
  } finally {
    close()
  }
})
