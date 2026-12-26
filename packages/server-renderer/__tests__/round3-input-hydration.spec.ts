// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const source = `export const View = p => <form onDoubleClick={p.record}>
  <input defaultValue={p.initial}/>
  <input type="checkbox" defaultChecked={p.checked}/>
  <input defaultValue={p.initial} value={p.live}/>
</form>`
const server = compileNodePlan(source, 'server')
const client = compileNodePlan(source, 'hydrate')

it.each([false, true])(
  'claims direct input defaults and a mapped event once (edited=%s)',
  async edited => {
    const record = vi.fn()
    const props = { initial: 'reset', checked: true, live: 'controlled', record }
    const host = document.createElement('div')
    host.innerHTML = await server.renderToString(server.View, { props })
    const [text, box, controlled] = host.querySelectorAll('input')
    expect([text.value, box.checked, controlled.value]).toEqual(['reset', true, 'controlled'])
    if (edited) {
      text.value = 'edited'
      box.checked = false
    }
    const root = client.hydrateRoot(host, client.View, { props })
    try {
      await root.ready
      expect(host.querySelector('input')).toBe(text)
      expect([text.value, box.checked, controlled.value]).toEqual([
        edited ? 'edited' : 'reset',
        !edited,
        'controlled',
      ])
      text.dispatchEvent(new Event('dblclick', { bubbles: true }))
      expect(record).toHaveBeenCalledTimes(1)
      text.form!.reset()
      expect([text.value, box.checked, controlled.value]).toEqual(['reset', true, 'reset'])
    } finally {
      root.unmount()
    }
  },
)
