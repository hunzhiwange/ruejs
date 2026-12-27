// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const arrayRead = "s.items.join(',')"
const recordRead = "s.record.n + ':' + s.other.n"

describe('round 6 hydrated state writes', () => {
  it.each([
    ['K21', 's.items.push(arg())', arrayRead],
    ['K22', 's.items?.push(arg())', arrayRead],
    ['K23', 's.items.push?.(arg())', arrayRead],
    ['K24', '(s.items.push)(arg())', arrayRead],
    ['K25', 's.items[method](arg())', arrayRead],
    ['K26', 's?.items.push(arg())', arrayRead],
    ['K27', '(s.record.n) = 2', recordRead],
    ['K28', '(s.record.n) += 1', recordRead],
    ['K29', '(s.record.n)++', recordRead],
    ['K30', '(s.record.n as number) = 2', recordRead],
  ])('%s %s', async (_, write, read) => {
    const array = read === arrayRead
    const initial = array ? 'A' : '1:2'
    const expected = array ? 'A,B' : '2:2'
    const source = `
      import { useState } from '@rue-js/rue'
      export const trace = []
      export let change, read
      export function View() {
        const items = ['A']
        Object.defineProperty(items, 'push', {
          get() { trace.push('get'); return Array.prototype.push }
        })
        const [s] = useState({ items, record: { n: 1 }, other: { n: 2 } })
        const method = 'push'
        const arg = () => { trace.push('arg'); return 'B' }
        change = () => { ${write} }
        read = () => ${read}
        return <p>{${read}}</p>
      }`
    const server = compileNodePlan(source, 'server')
    const client = compileNodePlan(
      source + ";export {nextTick,setReactiveScheduling} from '@rue-js/rue'",
      'hydrate',
    )
    const host = document.createElement('section')
    host.innerHTML = await server.renderToString(server.View)
    expect(host.textContent).toBe(initial)
    const paragraph = host.querySelector('p')
    client.setReactiveScheduling('sync')
    const root = client.hydrateRoot(host, client.View)
    try {
      await root.ready
      expect(host.querySelector('p')).toBe(paragraph)
      expect([client.read(), host.textContent]).toEqual([initial, initial])
      client.change()
      await client.nextTick()
      expect(client.trace).toEqual(array ? ['get', 'arg'] : [])
      expect([client.read(), host.textContent]).toEqual([expected, expected])
    } finally {
      root.unmount()
      client.setReactiveScheduling('frame')
    }
  })
})
