// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const source = `
import { Fragment as Group } from '@rue-js/rue'
export { nextTick } from '@rue-js/rue'
const Pair = () => <><b><span/></b><i/></>
export const View = p => <Group ref={p.target}>text<Group><Pair/></Group></Group>
export const List = p => <Group ref={p.target}>
  {p.rows.map(id => <b key={id}>{id}</b>)}
  {p.extra ? <em/> : null}
</Group>
export const Plain = p => <Group><b ref={p.target}/></Group>
`
const server = compileNodePlan(source, 'server')
const client = compileNodePlan(source, 'hydrate')
const objectRef = () => ({ current: null as Element[] | null })
async function render(view: string, props: object) {
  const host = document.createElement('main')
  host.innerHTML = await server.renderToString(server[view], { props })
  return host
}

it('U16 collects direct roots through nested fragments and a multi-root component', async () => {
  const target = objectRef()
  const host = await render('View', { target })
  expect(target.current).toBeNull()
  expect(host.innerHTML).toMatch(/^<!--r:b:(\d+)-->.*<!--\/r:b:\1-->$/)
  const nodes = Array.from(host.children)
  const root = client.hydrateRoot(host, client.View, { props: { target } })
  await root.ready
  const elements = target.current!
  expect(elements.map(el => el.tagName)).toEqual(['B', 'I'])
  elements.forEach((el, i) => expect(el).toBe(nodes[i]))
  root.unmount()
  root.unmount()
  expect(elements).toHaveLength(0)
  expect(target.current).toBeNull()
})

it('U17 retains plain fragment output and U21 ordinary element refs', async () => {
  const target = { current: null }
  const host = await render('Plain', { target })
  expect(host.innerHTML).not.toContain('r:b:')
  const b = host.firstElementChild
  const root = client.hydrateRoot(host, client.Plain, { props: { target } })
  await root.ready
  expect(target.current).toBe(b)
  root.unmount()
  expect(target.current).toBeNull()
})

it('U18 publishes once, clears once and never publishes a failed claim', async () => {
  const target = vi.fn((nodes: Element[] | null) => nodes?.map(el => el.tagName) ?? null)
  const host = await render('View', { target })
  expect(target).not.toHaveBeenCalled()
  host.append(document.createElement('aside'))
  expect(() => client.hydrateRoot(host, client.View, { props: { target } })).toThrow()
  expect(target).not.toHaveBeenCalled()
  host.lastChild!.remove()
  const root = client.hydrateRoot(host, client.View, { props: { target } })
  await root.ready
  root.unmount()
  root.unmount()
  expect(target.mock.results.map(r => r.value)).toEqual([['B', 'I'], null])
})

it('U19 keeps the same array across keyed moves, branches and empty lists', async () => {
  const target = objectRef()
  const props = { target, rows: ['a', 'b'], extra: false }
  const host = await render('List', props)
  const root = client.hydrateRoot(host, client.List, { props })
  await root.ready
  const elements = target.current!
  const [a, b] = elements
  root.updateProps({ ...props, rows: ['b', 'a'] })
  await client.nextTick()
  expect(target.current).toBe(elements)
  expect(elements.map(el => el.textContent)).toEqual(['b', 'a'])
  expect(elements[0]).toBe(b)
  expect(elements[1]).toBe(a)
  root.updateProps({ target, rows: [], extra: true })
  await client.nextTick()
  expect(elements.map(el => el.tagName)).toEqual(['EM'])
  root.updateProps({ target, rows: [], extra: false })
  await client.nextTick()
  expect(target.current).toBe(elements)
  expect(elements).toHaveLength(0)
  root.unmount()
  expect(target.current).toBeNull()
})

it('releases replaced refs without clearing a newer binding', async () => {
  const first = objectRef()
  const target = vi.fn()
  const props = { target: first, rows: ['a'] }
  const host = await render('List', props)
  const root = client.hydrateRoot(host, client.List, { props })
  await root.ready
  const old = first.current!
  root.updateProps({ ...props, target })
  await client.nextTick()
  expect(first.current).toBeNull()
  expect(old).toHaveLength(0)
  root.updateProps({ target, rows: ['b', 'a'] })
  await client.nextTick()
  expect(target).toHaveBeenCalledTimes(1)
  expect(target.mock.calls[0][0]).toHaveLength(2)
  root.updateProps(props)
  await client.nextTick()
  expect(target).toHaveBeenCalledTimes(2)
  expect(target).toHaveBeenLastCalledWith(null)
  const latest = [document.createElement('u')]
  first.current = latest
  root.unmount()
  expect(first.current).toBe(latest)
})
