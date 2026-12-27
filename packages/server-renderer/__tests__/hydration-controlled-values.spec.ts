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
    `<${tag} value={props.value} title={props.title ?? props.value}/>`,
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

  root.updateProps({ value: 'base', title: 'updated' })
  await vi.waitFor(() => expect(control.title).toBe('updated'))
  expect(host.querySelector(tag)).toBe(control)
  expect([control.value, control.selectionStart, control.selectionEnd]).toEqual(['edited', 2, 2])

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

it.each([true, false])(
  'retains only pre-claim edits with distinct reset defaults (edited=%s)',
  async edited => {
    const fields = { value: '', defaultValue: 'reset' }
    const flags = { checked: false, defaultChecked: true }
    const { host, hydrate } = await renderControl(
      '<form><input {...props.fields} title={props.title}/><input type="checkbox" {...props.flags}/></form>',
      { fields, flags },
    )
    const [text, box] = host.querySelectorAll('input')
    const edit = () => {
      text.value = 'draft'
      box.checked = true
    }
    if (edited) edit()
    const root = hydrate()
    try {
      await root.ready
      if (!edited) edit()
      root.updateProps({ fields: { ...fields }, flags: { ...flags }, title: 'updated' })
      await vi.waitFor(() => expect(text.title).toBe('updated'))
      expect([text.value, box.checked]).toEqual([edited ? 'draft' : '', edited])

      root.updateProps({ fields: {}, flags: {}, title: 'removed' })
      await vi.waitFor(() => expect(text.title).toBe('removed'))
      expect([text.defaultValue, box.defaultChecked]).toEqual(['', false])
      edit()
      root.updateProps({ fields, flags, title: 'controlled' })
      await vi.waitFor(() => expect(text.title).toBe('controlled'))
      expect([text.value, box.checked]).toEqual(['', false])
      text.form!.reset()
      expect([text.value, box.checked]).toEqual(['reset', true])
    } finally {
      root.unmount()
    }
  },
)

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

const selection = (select: HTMLSelectElement) =>
  Array.from(select.options, option => [option.selected, option.defaultSelected])

it('changes the select reset target without moving an edit and clears removed defaults', async () => {
  const { host, hydrate } = await renderControl(
    '<form><select {...props}><option>A</option><option>B</option><option>C</option></select></form>',
    { defaultValue: 'A' },
  )
  const select = host.querySelector('select')!
  const root = hydrate()
  await root.ready
  select.value = 'C'
  root.updateProps({ defaultValue: 'B' })
  await vi.waitFor(() =>
    expect(selection(select)).toEqual([
      [false, false],
      [false, true],
      [true, false],
    ]),
  )
  select.form!.reset()
  expect(select.value).toBe('B')
  root.updateProps({})
  await vi.waitFor(() =>
    expect(selection(select)).toEqual([
      [false, false],
      [true, false],
      [false, false],
    ]),
  )
  select.form!.reset()
  expect(select.value).toBe('A')
  root.unmount()
})

it('preserves individual duplicate options across claim and multiple default changes', async () => {
  const { host, hydrate } = await renderControl(
    '<form><select multiple defaultValue={props.initial}><option>A</option><option>A</option><option>B</option><option>C</option></select></form>',
    { initial: ['A'] },
  )
  const select = host.querySelector('select')!
  select.options[0].selected = false
  select.options[3].selected = true
  const root = hydrate()
  await root.ready
  expect(selection(select)).toEqual([
    [false, true],
    [true, true],
    [false, false],
    [true, false],
  ])
  root.updateProps({ initial: ['B', 'C'] })
  await vi.waitFor(() =>
    expect(selection(select)).toEqual([
      [false, false],
      [true, false],
      [false, true],
      [true, true],
    ]),
  )
  select.form!.reset()
  expect(Array.from(select.selectedOptions, option => option.value)).toEqual(['B', 'C'])
  root.unmount()
})

it('keeps controlled selection separate from its reset default starting at claim', async () => {
  const { host, hydrate } = await renderControl(
    '<form><select value={props.live} defaultValue={props.initial}><option>A</option><option>B</option><option>C</option></select></form>',
    { live: 'C', initial: 'A' },
  )
  const select = host.querySelector('select')!
  const root = hydrate()
  await root.ready
  expect(selection(select)).toEqual([
    [false, true],
    [false, false],
    [true, false],
  ])
  root.updateProps({ live: 'A', initial: 'B' })
  await vi.waitFor(() =>
    expect(selection(select)).toEqual([
      [true, false],
      [false, true],
      [false, false],
    ]),
  )
  select.form!.reset()
  expect(select.value).toBe('B')
  root.unmount()
})

it.each([false, true])(
  'waits for async options and respects disposal (unmount=%s)',
  async unmount => {
    const source = `
    const Options = async props => {
      await props.wait
      return <optgroup><option>A</option><option>B</option><option>C</option></optgroup>
    }
    export const View = props => <form><select defaultValue={props.initial}><Options wait={props.wait}/></select></form>
  `
    const server = compileNodePlan(source, 'server')
    const client = compileNodePlan(source, 'hydrate')
    const host = document.createElement('div')
    host.innerHTML = await server.renderToString(server.View, { props: { initial: 'A' } })
    const select = host.querySelector('select')!
    let resolve!: () => void
    const wait = new Promise<void>(done => {
      resolve = done
    })
    const root = client.hydrateRoot(host, client.View, { props: { initial: 'A', wait } })
    select.value = 'C'
    root.updateProps({ initial: 'B', wait })
    await Promise.resolve()
    expect(select.options[0].defaultSelected).toBe(true)
    if (unmount) root.unmount()
    resolve()
    await root.ready
    expect(select.value).toBe('C')
    expect(select.options[1].defaultSelected).toBe(!unmount)
    if (!unmount) {
      select.form!.reset()
      expect(select.value).toBe('B')
      root.unmount()
    }
  },
)

it('clears the implicit first selection when no option matches a controlled value', async () => {
  const { host, hydrate } = await renderControl(
    '<select value={props.live}><option>A</option><option>B</option></select>',
    { live: 'C' },
  )
  const root = hydrate()
  await root.ready
  expect(host.querySelector('select')!.selectedIndex).toBe(-1)
  root.unmount()
})
