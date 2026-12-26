// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'
import { patchDOMProps } from '../../runtime/src/dom/props'

async function render(template: string, props: Record<string, unknown>) {
  const source = 'export const View = props => (' + template + ')'
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const html = await server.renderToString(server.View, { props })
  const host = document.createElement('div')
  host.innerHTML = html
  return { html, host, hydrate: () => client.hydrateRoot(host, client.View, { props }) }
}

it('shares class normalization and escapes quoted class names once in SSR', async () => {
  const cls = ['base', [null, { ready: true, hidden: false }, 'a"&b']]
  const { html, host, hydrate } = await render(
    '<div className={props.cls}><svg {...props.extra}/></div>',
    { cls, extra: { class: cls } },
  )
  expect(html.match(/class="base ready a&quot;&amp;b"/g)).toHaveLength(2)
  const nodes = [...host.querySelectorAll('[class]')]
  const read = () => nodes.map(node => node.getAttribute('class'))
  const mounted = document.createElement('div')
  patchDOMProps(mounted, { className: cls })
  expect(read()).toEqual([mounted.className, mounted.className])
  const root = hydrate()
  await root.ready
  expect(read()).toEqual(['base ready a"&b', 'base ready a"&b'])
  root.updateProps({ cls: null, extra: {} })
  await vi.waitFor(() => expect(read()).toEqual([null, null]))
  root.updateProps({ cls: ['base', { ready: true }], extra: { class: [] } })
  await vi.waitFor(() => expect(read()).toEqual(['base ready', '']))
  root.unmount()
})

it.each(['innerHTML', 'dangerouslySetInnerHTML'])(
  'releases only the subtree controlled by %s',
  async key => {
    const raw = (value: string | null) => ({
      [key]: key === 'innerHTML' ? value : { __html: value },
    })
    const click = vi.fn()
    const { host, hydrate } = await render(
      '<main title={props.title}><section {...props.extra}/><button onClick={props.click}>keep</button></main>',
      { extra: raw('<em>first</em>'), click },
    )
    const section = host.querySelector('section')!
    const main = host.querySelector('main')!
    const siblings = [...main.childNodes]
    const button = host.querySelector('button')!
    const first = section.firstChild
    const root = hydrate()
    await root.ready
    root.updateProps({ extra: raw('<em>first</em>'), title: 'next', click })
    await vi.waitFor(() => expect(main.title).toBe('next'))
    expect(section.firstChild).toBe(first)
    for (const removed of [raw(null), {}, raw('')]) {
      root.updateProps({ extra: raw('<em>next</em>'), click })
      await vi.waitFor(() => expect(section.innerHTML).toBe('<em>next</em>'))
      root.updateProps({ extra: removed, click })
      await vi.waitFor(() => expect(section.childNodes).toHaveLength(0))
    }
    expect([...main.childNodes]).toHaveLength(siblings.length)
    siblings.forEach((node, i) => expect(main.childNodes[i]).toBe(node))
    button.click()
    expect(click).toHaveBeenCalledOnce()
    root.unmount()
  },
)
