// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

async function render(template: string, props: Record<string, unknown>) {
  const source = 'export const View = props => (' + template + ')'
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.View, { props })
  return { host, hydrate: () => client.hydrateRoot(host, client.View, { props }) }
}

it('reads title once per render and tracks its dependency after claim', async () => {
  const read = vi.fn((value: string) => value)
  const { host, hydrate } = await render('<p title={props.read(props.value)} />', {
    read,
    value: 'first',
  })
  const node = host.querySelector('p')!
  expect(read.mock.calls).toEqual([['first']])
  read.mockClear()
  const root = hydrate()
  await root.ready
  expect(read.mock.calls).toEqual([['first']])
  root.updateProps({ read, value: 'next' })
  await vi.waitFor(() => expect(node.title).toBe('next'))
  expect(read.mock.calls).toEqual([['first'], ['next']])
  root.unmount()
})

it('replaces and detaches handlers with their native event name and phase', async () => {
  const events: string[] = []
  const record = (label: string) => (e: Event) =>
    events.push([label, e.type, e.eventPhase].join('/'))
  const { host, hydrate } = await render(
    '<section title={props.title} onClickCapture={props.handler} onDoubleClick={props.handler} onFocus={props.handler} onGotPointerCapture={props.handler}><input /></section>',
    { handler: record('first'), title: 'first' },
  )
  const input = host.querySelector('input')!
  const section = host.querySelector('section')!
  const dispatch = () => {
    for (const name of ['click', 'dblclick', 'focusin', 'gotpointercapture']) {
      input.dispatchEvent(new Event(name, { bubbles: true }))
    }
    return events.splice(0)
  }
  const expected = (label: string) =>
    ['click/1', 'dblclick/3', 'focusin/3', 'gotpointercapture/3'].map(event => label + '/' + event)
  const root = hydrate()
  await root.ready
  expect(dispatch()).toEqual(expected('first'))
  root.updateProps({ handler: record('next'), title: 'next' })
  await vi.waitFor(() => expect(section.title).toBe('next'))
  expect(dispatch()).toEqual(expected('next'))
  root.unmount()
  expect(dispatch()).toEqual([])
})

it('releases the old ref before binding the next and clears the last ref on unmount', async () => {
  const calls: unknown[] = []
  const cleanup = () => calls.push('cleanup')
  const initial = (el: Element | null) => {
    calls.push(el)
    return cleanup
  }
  const fallback = (el: Element | null) => {
    calls.push(el)
  }
  const object = { current: null }
  const { host, hydrate } = await render('<input ref={props.target} title={props.title}/>', {
    target: initial,
    title: 'first',
  })
  const node = host.querySelector('input')!
  const root = hydrate()
  await root.ready
  expect(calls).toEqual([node])
  root.updateProps({ target: initial, title: 'unchanged ref' })
  await vi.waitFor(() => expect(node.title).toBe('unchanged ref'))
  expect(calls).toEqual([node])
  root.updateProps({ target: fallback, title: 'fallback' })
  await vi.waitFor(() => expect(node.title).toBe('fallback'))
  expect(calls).toEqual([node, 'cleanup', node])
  root.updateProps({ target: object, title: 'object' })
  await vi.waitFor(() => expect(object.current).toBe(node))
  expect(calls).toEqual([node, 'cleanup', node, null])
  root.unmount()
  expect(object.current).toBeNull()
  expect(calls).toEqual([node, 'cleanup', node, null])
})

it.each(['value={props.attrs.value}', '{...props.attrs}'])(
  'preserves native numbering and indeterminate progress with %s',
  async binding => {
    const { host, hydrate } = await render(
      `<ol><li ${binding}><progress max="10" ${binding} /></li></ol>`,
      { attrs: {} },
    )
    const item = host.querySelector('li')!
    const progress = host.querySelector('progress')!
    const check = (value: number | null) => {
      const attribute = value === null ? null : String(value)
      expect(host.querySelector('li')).toBe(item)
      expect(host.querySelector('progress')).toBe(progress)
      expect(item.getAttribute('value')).toBe(attribute)
      expect(progress.getAttribute('value')).toBe(attribute)
      expect(progress.position).toBe(value === null ? -1 : value / 10)
    }
    check(null)
    const root = hydrate()
    await root.ready
    check(null)
    for (const attrs of [{ value: 5 }, { value: null }, { value: 8 }, { value: 0 }, {}]) {
      root.updateProps({ attrs })
      await vi.waitFor(() => check(attrs.value ?? null))
    }
    root.unmount()
  },
)
