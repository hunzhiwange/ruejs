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

const areaSource = 'export const View = props => <form><textarea {...props.text}/></form>'
const areaServer = compileNodePlan(areaSource, 'server')
const areaClient = compileNodePlan(areaSource, 'hydrate')

async function renderArea(text: Record<string, string>) {
  const props = { text }
  const host = document.createElement('div')
  host.innerHTML = await areaServer.renderToString(areaServer.View, { props })
  const area = host.querySelector('textarea')!
  return { host, area, hydrate: () => areaClient.hydrateRoot(host, areaClient.View, { props }) }
}

it.each([false, true])('updates and removes textarea reset text (edited=%s)', async edited => {
  const { host, area, hydrate } = await renderArea({ defaultValue: 'A' })
  expect([area.value, area.defaultValue]).toEqual(['A', 'A'])
  const root = hydrate()
  try {
    await root.ready
    if (edited) area.value = 'edited'
    root.updateProps({ text: { defaultValue: 'B' } })
    await vi.waitFor(() => expect(area.defaultValue).toBe('B'))
    expect(host.querySelector('textarea')).toBe(area)
    expect(area.hasAttribute('defaultValue')).toBe(false)
    expect(area.childNodes).toHaveLength(1)
    expect(area.value).toBe(edited ? 'edited' : 'B')
    area.form!.reset()
    expect([area.value, area.defaultValue]).toEqual(['B', 'B'])
    if (edited) area.value = 'again'
    root.updateProps({ text: {} })
    await vi.waitFor(() => expect(area.defaultValue).toBe(''))
    expect(area.value).toBe(edited ? 'again' : '')
    area.form!.reset()
    expect(area.value).toBe('')
  } finally {
    root.unmount()
  }
})

it.each([false, true])('claims independent textarea values (default first=%s)', async first => {
  const text = first ? { defaultValue: 'A', value: 'B' } : { value: 'B', defaultValue: 'A' }
  const { host, area, hydrate } = await renderArea(text)
  expect([area.value, area.defaultValue]).toEqual(['B', 'B'])
  document.body.append(host)
  area.focus()
  area.setSelectionRange(0, 1)
  const root = hydrate()
  try {
    await root.ready
    expect(host.querySelector('textarea')).toBe(area)
    expect(document.activeElement).toBe(area)
    expect([area.selectionStart, area.selectionEnd]).toEqual([0, 1])
    expect([area.value, area.defaultValue]).toEqual(['B', 'A'])
    expect(area.childNodes).toHaveLength(1)
    area.form!.reset()
    expect([area.value, area.defaultValue]).toEqual(['A', 'A'])
  } finally {
    root.unmount()
    host.remove()
  }
})

it('preserves textarea edits through claim, composition and release of control', async () => {
  const { host, area, hydrate } = await renderArea({ value: 'B', defaultValue: 'A' })
  area.value = 'edited'
  area.setSelectionRange(1, 3)
  const root = hydrate()
  try {
    await root.ready
    expect([area.value, area.defaultValue]).toEqual(['edited', 'A'])
    root.updateProps({ text: { value: 'B', defaultValue: 'next' } })
    await vi.waitFor(() => expect(area.defaultValue).toBe('next'))
    expect([area.value, area.selectionStart, area.selectionEnd]).toEqual(['edited', 1, 3])
    area.dispatchEvent(new CompositionEvent('compositionstart'))
    area.value = 'pinyin'
    root.updateProps({ text: { value: 'C', defaultValue: 'reset' } })
    await vi.waitFor(() => expect(area.defaultValue).toBe('reset'))
    expect(area.value).toBe('pinyin')
    area.dispatchEvent(new CompositionEvent('compositionend'))
    await Promise.resolve()
    expect(area.value).toBe('C')
    area.value = 'live edit'
    root.updateProps({ text: { value: 'C', defaultValue: 'updated' } })
    await vi.waitFor(() => expect(area.defaultValue).toBe('updated'))
    expect(area.value).toBe('live edit')
    root.updateProps({ text: { defaultValue: 'final' } })
    await vi.waitFor(() => expect(area.defaultValue).toBe('final'))
    expect(area.value).toBe('live edit')
    expect(host.querySelector('textarea')).toBe(area)
    area.form!.reset()
    expect(area.value).toBe('final')
  } finally {
    root.unmount()
  }
})
