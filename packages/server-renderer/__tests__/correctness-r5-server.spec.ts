// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

async function claim(template: string, props: Record<string, unknown>) {
  const source = 'export const View = p => (' + template + ')'
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.View, { props })
  const node = host.firstElementChild!
  const root = client.hydrateRoot(host, client.View, { props })
  return { host, node, root }
}

it('updates an explicitly undefined prop after claim', async () => {
  const { host, node, root } = await claim('<p>{p.label ?? "empty"}</p>', { label: undefined })
  try {
    await root.ready
    expect(node.textContent).toBe('empty')
    root.updateProps({ label: 'ready' })
    await vi.waitFor(() => expect(node.textContent).toBe('ready'))
    expect(host.firstElementChild).toBe(node)
  } finally {
    root.unmount()
  }
})

it('adds a native spread key while retaining every previous value', async () => {
  const { host, node, root } = await claim('<button {...p}/>', { title: 'fixed' })
  try {
    await root.ready
    expect(node.hasAttribute('disabled')).toBe(false)
    root.updateProps({ title: 'fixed', disabled: true })
    await vi.waitFor(() => expect(node.hasAttribute('disabled')).toBe(true))
    expect(node.getAttribute('title')).toBe('fixed')
    expect(host.firstElementChild).toBe(node)
  } finally {
    root.unmount()
  }
})

it('removes the claimed SVG reference from the XLink namespace', async () => {
  const ns = 'http://www.w3.org/1999/xlink'
  const { host, node, root } = await claim('<svg><use xlink:href={p.href}/></svg>', {
    href: '#icon',
  })
  const use = node.querySelector('use')!
  try {
    await root.ready
    expect(use.getAttributeNS(ns, 'href')).toBe('#icon')
    root.updateProps({ href: null })
    await vi.waitFor(() => expect(use.getAttributeNS(ns, 'href')).toBeNull())
    expect(host.querySelector('use')).toBe(use)
  } finally {
    root.unmount()
  }
})

it('updates the text of the claimed HTML title', async () => {
  const { host, node, root } = await claim('<title>{p.text}</title>', { text: 'before' })
  try {
    await root.ready
    expect(node.textContent).toBe('before')
    root.updateProps({ text: 'after' })
    await vi.waitFor(() => expect(node.textContent).toBe('after'))
    expect(host.firstElementChild).toBe(node)
  } finally {
    root.unmount()
  }
})

it('claims the committed action without reading the streamed fallback state', async () => {
  const source = `
    import { Suspense } from '@rue-js/rue'
    import { useActionState } from '@rue-js/runtime/internal/reactive'
    const action = Object.assign(async n => n, { $$id: 'row#save' })
    const Row = p => {
      const [state, submit] = useActionState(action, p.label)
      return <form action={submit}><p>{state}</p></form>
    }
    const Ready = async () => { await Promise.resolve(); return <Row label="real"/> }
    export const Panel = () => <Suspense fallback={<Row label="temporary"/>}><Ready/></Suspense>
  `
  const server = compileNodePlan(
    `
    import { createCompiledClientReference } from '@rue-js/runtime/server'
    export { renderServerFrameStream } from '@rue-js/runtime/internal/ssr'
    export { Panel } from './panel.js'
    const Ref = createCompiledClientReference('ui', 'Panel')
    export const View = () => <Ref/>
  `,
    'server',
    false,
    { './panel.js': source },
  )
  const client = compileNodePlan(
    source + "export { hydrateServerFrame } from '@rue-js/runtime/internal/hydrate'",
    'hydrate',
  )
  const { stream, frame } = await server.renderServerFrameStream(server.View, {
    resolve: () => server.Panel,
  })
  expect(await new Response(stream).text()).toContain('temporary')
  const result = await frame
  expect(result.references[0].actionStates).toEqual(['real'])
  const host = document.createElement('div')
  host.innerHTML = result.html
  expect(host.textContent).toBe('real')
  const root = await client.hydrateServerFrame(host, result, () => client.Panel)
  try {
    expect(host.textContent).toBe('real')
  } finally {
    root.unmount()
  }
})
