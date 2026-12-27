// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const source = `
const Item = props => <li>{props.label}</li>
export const Block = p => <ul>{p.rows.map(({id}, i, items) => {
  const local = p.log('body', id)
  const nested = x => { return x }
  if (local === 'skip') return
  if (i) return <li key={p.log('other', items[i].id)}>{p.log('text', local)}</li>
  return <Item key={p.log('key', local)} label={p.log('text', nested(local))}/>
})}</ul>
export const Direct = p => <ul>{p.rows.map(x => <li key={p.log('key', x.id)}>{x.id}</li>)}</ul>
export const Plain = p => <ul>{p.rows.map(x => {
 const label = p.log('body', x.id)
 return <li>{label}</li>
})}{p.rows.map(x => <li key={p.log('key', x.id)}>{x.id}</li>)}</ul>`
const server = compileNodePlan(source, 'server')
const client = compileNodePlan(source, 'hydrate')

function fixture(ids: string[]) {
  const trace: string[] = []
  const props = {
    rows: ids.map(id => ({ id })),
    log(kind: string, id: string) {
      trace.push(kind + ':' + id)
      if (id === 'throw' && kind === 'other') throw new Error('row error')
      return id
    },
  }
  return { trace, props }
}

it.each([
  ['Y14 block', 'Block', ['a'], 'a', ['body:a', 'key:a', 'text:a']],
  ['Y15 expression', 'Direct', ['a', 'b'], 'ab', ['key:a', 'key:b']],
  ['Y16 independent unkeyed', 'Plain', ['a'], 'aa', ['body:a', 'key:a']],
  ['Y22 early return', 'Block', ['skip', 'b'], 'b', ['body:skip', 'body:b', 'other:b', 'text:b']],
] as const)('%s evaluates once per stage', async (_, view, ids, content, expected) => {
  const { props, trace } = fixture([...ids])
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server[view], { props })
  expect(trace).toEqual(expected)
  expect(host.textContent).toBe(content)
  const first = host.firstChild
  trace.length = 0
  const root = client.hydrateRoot(host, client[view], { props })
  try {
    await root.ready
    expect(trace).toEqual(expected)
    expect(host.textContent).toBe(content)
    expect(host.firstChild).toBe(first)
  } finally {
    root.unmount()
  }
})

it.each([
  ['a', /duplicate list key.*\/1/],
  ['throw', /row error/],
] as const)('stops before rendering invalid row %s', async (id, error) => {
  const { trace, props } = fixture(['a', id, 'c'])
  await expect(server.renderToString(server.Block, { props })).rejects.toThrow(error)
  expect(trace).toEqual(['body:a', 'key:a', 'text:a', 'body:' + id, 'other:' + id])
  const host = document.createElement('div')
  const valid = fixture(['a', 'b'])
  host.innerHTML = await server.renderToString(server.Block, { props: valid.props })
  trace.length = 0
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    expect(() => client.hydrateRoot(host, client.Block, { props })).toThrow(error)
    expect(trace).toEqual(['body:a', 'key:a', 'body:' + id, 'other:' + id])
  } finally {
    report.mockRestore()
  }
  expect(host.textContent).toBe('ab')
  valid.trace.length = 0
  const root = client.hydrateRoot(host, client.Block, { props: valid.props })
  try {
    await root.ready
    expect(valid.trace).toEqual(['body:a', 'key:a', 'body:b', 'other:b', 'text:a', 'text:b'])
  } finally {
    root.unmount()
  }
})
