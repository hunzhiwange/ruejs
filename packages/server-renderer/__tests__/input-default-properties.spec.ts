// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const source =
  'export const View = props => <form><input {...props.text}/><input type="checkbox" {...props.box}/></form>'
const server = compileNodePlan(source, 'server')
const client = compileNodePlan(source, 'hydrate')

it.each([false, true])(
  'claims input defaults and retains dirty state (edited=%s)',
  async edited => {
    const props = { text: { defaultValue: 'hello<&"' }, box: { defaultChecked: true } }
    const host = document.createElement('div')
    host.innerHTML = await server.renderToString(server.View, { props })
    const [text, box] = host.querySelectorAll('input')
    expect([text.value, box.checked]).toEqual(['hello<&"', true])
    if (edited) {
      text.value = 'edited'
      box.checked = false
    }
    const root = client.hydrateRoot(host, client.View, { props })
    try {
      await root.ready
      expect(host.querySelector('input')).toBe(text)
      expect([text.value, box.checked]).toEqual([edited ? 'edited' : 'hello<&"', !edited])
      root.updateProps({ text: { defaultValue: 'next' }, box: { defaultChecked: false } })
      await vi.waitFor(() => expect(text.defaultValue).toBe('next'))
      expect([text.value, box.checked, box.defaultChecked]).toEqual([
        edited ? 'edited' : 'next',
        false,
        false,
      ])
      text.form!.reset()
      expect(text.value).toBe('next')
      root.updateProps({ text: {}, box: {} })
      await vi.waitFor(() => expect(text.hasAttribute('value')).toBe(false))
      expect(text.value).toBe('')
    } finally {
      root.unmount()
    }
  },
)

it('serializes controlled initial state once and claims separate reset defaults', async () => {
  const props = {
    text: { defaultValue: 'reset', value: 'live' },
    box: { checked: false, defaultChecked: true },
  }
  const html = await server.renderToString(server.View, { props })
  expect(html.match(/ value=/g)).toHaveLength(1)
  expect(html.toLowerCase()).not.toMatch(/defaultvalue|defaultchecked| checked/)
  const host = document.createElement('div')
  host.innerHTML = html
  const [text, box] = host.querySelectorAll('input')
  expect([text.value, box.checked]).toEqual(['live', false])
  const root = client.hydrateRoot(host, client.View, { props })
  try {
    await root.ready
    expect([text.value, box.checked]).toEqual(['live', false])
    text.form!.reset()
    expect([text.value, box.checked]).toEqual(['reset', true])
  } finally {
    root.unmount()
  }
})
