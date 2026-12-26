// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

async function renderControl(template: string, props: Record<string, unknown>) {
  const source = 'export const View = props => (' + template + ')'
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.View, { props })
  return { host, hydrate: () => client.hydrateRoot(host, client.View, { props }) }
}

it.each(['input', 'textarea'])('preserves edits and composition on a claimed %s', async tag => {
  const { host, hydrate } = await renderControl(
    `<${tag} value={props.value} title={props.value}/>`,
    { value: 'base' },
  )
  const control = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(tag)!
  control.value = 'edited'
  control.setSelectionRange(2, 2)
  const added = vi.spyOn(control, 'addEventListener')
  const removed = vi.spyOn(control, 'removeEventListener')
  const root = hydrate()
  await root.ready
  expect(host.querySelector(tag)).toBe(control)
  expect([control.value, control.selectionStart]).toEqual(['edited', 2])

  control.dispatchEvent(new CompositionEvent('compositionstart'))
  control.value = 'pinyin'
  root.updateProps({ value: 'during' })
  await vi.waitFor(() => expect(control.title).toBe('during'))
  expect(control.value).toBe('pinyin')
  control.dispatchEvent(new CompositionEvent('compositionend'))
  await Promise.resolve()
  expect(control.value).toBe('during')
  root.updateProps({ value: 'after' })
  await vi.waitFor(() => expect(control.value).toBe('after'))

  control.dispatchEvent(new CompositionEvent('compositionstart'))
  control.value = 'last edit'
  control.dispatchEvent(new CompositionEvent('compositionend'))
  root.unmount()
  for (const type of ['compositionstart', 'compositionupdate', 'compositionend']) {
    const registrations = added.mock.calls.filter(([name]) => name === type)
    expect(registrations).toHaveLength(1)
    expect(removed.mock.calls).toContainEqual(registrations[0])
  }
  await Promise.resolve()
  expect(control.value).toBe('last edit')
  control.dispatchEvent(new CompositionEvent('compositionstart'))
  control.dispatchEvent(new CompositionEvent('compositionend'))
  await Promise.resolve()
  expect(control.value).toBe('last edit')
})

it.each([false, true])(
  'resyncs a claimed optgroup when option values change (multiple=%s)',
  async multiple => {
    const { host, hydrate } = await renderControl(
      `<select ${multiple ? 'multiple' : ''} value={${multiple ? "['a','b']" : "'b'"}}>
      <optgroup><option value="a">A</option><option value={props.id}>B</option></optgroup>
    </select>`,
      { id: 'b' },
    )
    const select = host.querySelector('select')!
    const selected = () => Array.from(select.selectedOptions, option => option.value)
    const root = hydrate()
    await root.ready
    expect(selected()).toEqual(multiple ? ['a', 'b'] : ['b'])
    root.updateProps({ id: 'c' })
    await vi.waitFor(() => expect(selected()).toEqual(multiple ? ['a'] : []))
    if (!multiple) expect(select.selectedIndex).toBe(-1)
    root.updateProps({ id: 'b' })
    await vi.waitFor(() => expect(selected()).toEqual(multiple ? ['a', 'b'] : ['b']))
    root.unmount()
  },
)
