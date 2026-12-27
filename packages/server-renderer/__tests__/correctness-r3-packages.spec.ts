// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createI18n, useI18n } from '../../i18n/src'
import { createMemoryHistory, createRouter } from '../../router/src'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'
import { renderToString } from '../../runtime/src/compiler-runtime/ssr-writer'

async function prepare(template: string, props: Record<string, unknown>) {
  const source = 'export const View = props => (' + template + ')'
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.View, { props })
  return { host, claim: () => client.hydrateRoot(host, client.View, { props }) }
}

it('clears a directly bound innerHTML subtree on null after claim', async () => {
  const { host, claim } = await prepare('<section innerHTML={props.html}/>', { html: '<b>old</b>' })
  const section = host.querySelector('section')!
  const root = claim()
  try {
    await root.ready
    expect(section.textContent).toBe('old')
    root.updateProps({ html: null })
    await vi.waitFor(() => expect(section.childNodes).toHaveLength(0))
    expect(host.firstElementChild).toBe(section)
  } finally {
    root.unmount()
  }
})

it('binds object and callback refs at claim and releases both on unmount', async () => {
  const object = { current: null }
  const cleanup = vi.fn()
  const callback = vi.fn(() => cleanup)
  const { host, claim } = await prepare(
    '<div ref={props.object}><input ref={props.callback}/></div>',
    { object, callback },
  )
  const div = host.querySelector('div')
  const input = host.querySelector('input')
  const root = claim()
  try {
    await root.ready
    expect(object.current).toBe(div)
    expect(callback.mock.calls).toEqual([[input]])
    expect(cleanup).not.toHaveBeenCalled()
  } finally {
    root.unmount()
  }
  expect(object.current).toBeNull()
  expect(cleanup).toHaveBeenCalledOnce()
})

it('updates xml:lang in its original namespace on the claimed SVG node', async () => {
  const { host, claim } = await prepare('<svg><text xml:lang={props.lang}>Rue</text></svg>', {
    lang: 'en',
  })
  const text = host.querySelector('text')!
  const lang = () => text.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'lang')
  expect(lang()).toBe('en')
  const root = claim()
  try {
    await root.ready
    expect(lang()).toBe('en')
    root.updateProps({ lang: 'fr' })
    await vi.waitFor(() => expect(lang()).toBe('fr'))
    expect(host.querySelector('text')).toBe(text)
    expect(text.getAttributeNS(null, 'xml:lang')).toBeNull()
  } finally {
    root.unmount()
  }
})

it('resolves installed messages separately in two SSR roots', async () => {
  const render = (name: string) =>
    renderToString(
      () => {
        const plugin = createI18n({ messages: { en: { headline: name } } })
        plugin.install(null, [])
        return writer => {
          expect(useI18n()).toBe(plugin.global)
          writer.chunks.push(useI18n()._('headline'))
        }
      },
      { appTarget: {} },
    )
  expect(await Promise.all([render('left'), render('right')])).toEqual(['left', 'right'])
})

it('keeps cancellation when a superseded guard rejects after the next commit', async () => {
  const history = createMemoryHistory('/')
  const router = createRouter({
    history,
    routes: ['/', '/slow', '/next'].map(path => ({ path, component: () => null })),
  })
  let rejectGuard!: (reason: Error) => void
  router.beforeEach(to => {
    if (to?.path !== '/slow') return true
    return new Promise<boolean>((_, reject) => {
      rejectGuard = reject
    })
  })
  try {
    const pending = router.push('/slow')
    expect(rejectGuard).toBeTypeOf('function')
    await expect(router.push('/next')).resolves.toBeUndefined()
    rejectGuard(new Error('late guard'))
    await expect(pending).resolves.toMatchObject({ type: 'cancelled' })
    expect([history.location(), router.route.get()?.path]).toEqual(['/next', '/next'])
  } finally {
    router.dispose()
  }
})
