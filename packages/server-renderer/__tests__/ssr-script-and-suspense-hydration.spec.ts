// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const SVG_NS = 'http://www.w3.org/2000/svg'
const HTML_NS = 'http://www.w3.org/1999/xhtml'

async function readStreamText(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ''
  for (;;) {
    const part = await reader.read()
    if (part.done) break
    text += decoder.decode(part.value, { stream: true })
  }
  text += decoder.decode()
  return text
}

it('rejects HTML5 script double-escaped sequences and preserves leading newline in SSR textarea', async () => {
  const rawSource = `
    export const ScriptView = props => <script>{props.code}</script>
    export const StyleView = props => <style>{props.css}</style>
  `
  const rawServer = compileNodePlan(rawSource, 'server')

  await expect(
    rawServer.renderToString(rawServer.ScriptView, {
      props: { code: 'const payload = "<!--<script>"' },
    }),
  ).rejects.toThrow(/Rue unsafe raw text/)
  await expect(
    rawServer.renderToString(rawServer.ScriptView, {
      props: { code: 'const x = 1 <!-- comment' },
    }),
  ).rejects.toThrow(/Rue unsafe raw text/)
  await expect(
    rawServer.renderToString(rawServer.ScriptView, {
      props: { code: 'const x = "</ScRiPt>"' },
    }),
  ).rejects.toThrow(/Rue unsafe raw text/)
  await expect(
    rawServer.renderToString(rawServer.StyleView, {
      props: { css: 'body {} </STYLE>' },
    }),
  ).rejects.toThrow(/Rue unsafe raw text/)

  const safeScript = await rawServer.renderToString(rawServer.ScriptView, {
    props: { code: 'const ok = 1 < 2 && 3 > 2;' },
  })
  expect(safeScript).toContain('<script>const ok = 1 < 2 && 3 > 2;</script>')

  const textareaSource = `
    export const ValueTextarea = () => <textarea value={"\\nhello"} />
    export const ChildTextarea = () => <textarea>{"\\nhello"}</textarea>
  `
  const server = compileNodePlan(textareaSource, 'server')
  const browser = compileNodePlan(textareaSource, 'hydrate')

  const valueHtml = await server.renderToString(server.ValueTextarea)
  const valueHost = document.createElement('div')
  valueHost.innerHTML = valueHtml
  expect(valueHost.querySelector('textarea')!.value).toBe('\nhello')
  const valueHandle = browser.hydrateRoot(valueHost, browser.ValueTextarea)
  await valueHandle.ready
  expect(valueHost.querySelector('textarea')!.value).toBe('\nhello')
  valueHandle.unmount()

  const childHtml = await server.renderToString(server.ChildTextarea)
  const childHost = document.createElement('div')
  childHost.innerHTML = childHtml
  expect(childHost.querySelector('textarea')!.value).toBe('\nhello')
  const childHandle = browser.hydrateRoot(childHost, browser.ChildTextarea)
  await childHandle.ready
  expect(childHost.querySelector('textarea')!.value).toBe('\nhello')
  childHandle.unmount()
})

it('switches to client rendering without HydrationMismatchError when streaming Suspense emits r:s fallback or client-render marker', async () => {
  const failingServer = compileNodePlan(
    `
    import { Suspense } from '@rue-js/rue'
    export { renderToReadableStream } from '@rue-js/runtime/server'
    const FailingChild = async () => {
      await Promise.resolve()
      throw new Error('server suspense failure')
      return <p>never</p>
    }
    export const View = () => (
      <main>
        <Suspense fallback={<p>loading fallback</p>}>
          <FailingChild />
        </Suspense>
      </main>
    )
  `,
    'server',
  )

  const stream = await failingServer.renderToReadableStream(failingServer.View, {
    onError: () => 'DIGEST_1',
  })
  const wire = await readStreamText(stream)
  expect(wire).toContain('<!--r:s:0-->')
  expect(wire).toContain('data-rue-client-render="0"')

  const clientSource = `
    import { Suspense } from '@rue-js/rue'
    export const events = []
    const ClientChild = async () => {
      await Promise.resolve()
      return <p>client recovered</p>
    }
    export const View = () => (
      <main>
        <Suspense
          fallback={<p>loading fallback</p>}
          onPending={() => events.push('pending')}
          onResolve={() => events.push('resolve')}
        >
          <ClientChild />
        </Suspense>
      </main>
    )
  `
  const browser = compileNodePlan(clientSource, 'hydrate')

  const host = document.createElement('div')
  host.innerHTML = wire
  const handle = browser.hydrateRoot(host, browser.View)
  await handle.ready
  expect(host.textContent).toBe('client recovered')
  expect(host.querySelector('template[data-rue-client-render]')).toBeNull()
  expect(browser.events).toEqual(['pending', 'resolve'])
  handle.unmount()

  // Also verify hydrating while the stream is still paused at the r:s fallback before resume arrives
  const pausedServer = compileNodePlan(
    `
    import { Suspense } from '@rue-js/rue'
    export { renderToReadableStream } from '@rue-js/runtime/server'
    export let release
    const gate = new Promise(resolve => { release = resolve })
    const SlowChild = async () => {
      await gate
      return <p>server resolved</p>
    }
    export const View = () => (
      <main>
        <Suspense fallback={<p>loading fallback</p>}>
          <SlowChild />
        </Suspense>
      </main>
    )
  `,
    'server',
  )

  const pausedStream = await pausedServer.renderToReadableStream(pausedServer.View)
  const reader = pausedStream.getReader()
  const decoder = new TextDecoder()
  let partialWire = ''
  try {
    while (!partialWire.includes('</main>')) {
      const part = await reader.read()
      expect(part.done).toBe(false)
      partialWire += decoder.decode(part.value, { stream: true })
    }
  } finally {
    pausedServer.release()
    await reader.cancel('done reading shell')
  }
  expect(partialWire).toContain('<!--r:s:0-->')
  expect(partialWire).not.toContain('data-rue-resume')

  const browser2 = compileNodePlan(clientSource, 'hydrate')
  const host2 = document.createElement('div')
  host2.innerHTML = partialWire
  const handle2 = browser2.hydrateRoot(host2, browser2.View)
  await handle2.ready
  expect(host2.textContent).toBe('client recovered')
  expect(browser2.events).toEqual(['pending', 'resolve'])
  handle2.unmount()
})

it('preserves SVG namespace in streaming Suspense resume and claimServerHTML', async () => {
  const svgSuspenseSource = `
    import { Suspense } from '@rue-js/rue'
    export { renderToReadableStream } from '@rue-js/runtime/server'
    const AsyncCircle = async () => {
      await Promise.resolve()
      return <circle cx="10" cy="10" r="5" />
    }
    export const View = () => (
      <svg viewBox="0 0 20 20">
        <Suspense fallback={<rect width="4" height="4" />}>
          <AsyncCircle />
        </Suspense>
      </svg>
    )
  `
  const server = compileNodePlan(svgSuspenseSource, 'server')
  const browser = compileNodePlan(svgSuspenseSource, 'hydrate')

  const stream = await server.renderToReadableStream(server.View)
  const wire = await readStreamText(stream)
  expect(wire).toContain('data-rue-resume="0"')

  const host = document.createElement('div')
  document.body.appendChild(host)
  try {
    host.innerHTML = wire
    for (const oldScript of Array.from(host.querySelectorAll('script'))) {
      const executable = document.createElement('script')
      executable.textContent = oldScript.textContent
      oldScript.replaceWith(executable)
    }

    const circle = host.querySelector('circle')
    expect(circle).not.toBeNull()
    expect(circle!.namespaceURI).toBe(SVG_NS)
    expect(host.querySelector('rect')).toBeNull()
    expect(host.querySelector('template[data-rue-resume]')).toBeNull()

    const handle = browser.hydrateRoot(host, browser.View)
    await handle.ready
    expect(host.querySelector('circle')).toBe(circle)
    expect(circle!.namespaceURI).toBe(SVG_NS)
    handle.unmount()
  } finally {
    host.remove()
  }

  const slotBrowser = compileNodePlan(
    `
    export { claimServerHTML } from '@rue-js/runtime/internal/hydrate'
    export const SvgSlot = props => <svg viewBox="0 0 20 20">{props.children}</svg>
    export const ForeignSlot = props => (
      <svg viewBox="0 0 20 20">
        <foreignObject>{props.children}</foreignObject>
      </svg>
    )
  `,
    'hydrate',
  )

  const svgMountHost = document.createElement('div')
  const svgMountHandle = slotBrowser.mountClaimRoot(svgMountHost, slotBrowser.SvgSlot, {
    props: {
      children: slotBrowser.claimServerHTML('<circle cx="5" cy="5" r="2"></circle>'),
    },
  })
  await svgMountHandle.ready
  const mountedCircle = svgMountHost.querySelector('circle')
  expect(mountedCircle).not.toBeNull()
  expect(mountedCircle!.namespaceURI).toBe(SVG_NS)
  const svgSnapshot = svgMountHost.innerHTML
  svgMountHandle.unmount()

  const svgHydrateHost = document.createElement('div')
  svgHydrateHost.innerHTML = svgSnapshot
  const existingCircle = svgHydrateHost.querySelector('circle')
  expect(existingCircle).not.toBeNull()
  expect(existingCircle!.namespaceURI).toBe(SVG_NS)
  const svgHydrateHandle = slotBrowser.hydrateRoot(svgHydrateHost, slotBrowser.SvgSlot, {
    props: {
      children: slotBrowser.claimServerHTML('<circle cx="5" cy="5" r="2"></circle>'),
    },
  })
  await svgHydrateHandle.ready
  expect(svgHydrateHost.querySelector('circle')).toBe(existingCircle)
  expect(existingCircle!.namespaceURI).toBe(SVG_NS)
  svgHydrateHandle.unmount()

  const foreignHost = document.createElement('div')
  const foreignHandle = slotBrowser.mountClaimRoot(foreignHost, slotBrowser.ForeignSlot, {
    props: {
      children: slotBrowser.claimServerHTML('<span>inside foreign</span>'),
    },
  })
  await foreignHandle.ready
  const span = foreignHost.querySelector('span')
  expect(span).not.toBeNull()
  expect(span!.namespaceURI).toBe(HTML_NS)
  foreignHandle.unmount()
})

it('provides isolated appTarget context per concurrent SSR render and hydrateRoot', async () => {
  const source = `
    import { createContext, provideContext, useContext } from '@rue-js/rue'
    import { getCurrentAppTarget } from '@rue-js/rue/internal/app'
    export { renderToReadableStream } from '@rue-js/runtime/server'
    export { getCurrentAppTarget, provideContext }
    export const InstalledCtx = createContext('missing')

    const Child = async props => {
      const target = getCurrentAppTarget()
      props.onChild?.(target)
      await props.gate
      return <p>{String(target?.id ?? 'default') + ':' + useContext(InstalledCtx)}</p>
    }

    export const View = props => {
      const target = getCurrentAppTarget()
      props.onRoot?.(target)
      return <section><Child gate={props.gate} onChild={props.onChild} /></section>
    }
  `

  const server = compileNodePlan(source, 'server')
  let releaseA!: () => void
  let releaseB!: () => void
  const gateA = new Promise<void>(resolve => {
    releaseA = resolve
  })
  const gateB = new Promise<void>(resolve => {
    releaseB = resolve
  })

  const targetA = { id: 'req-A' }
  const targetB = { id: 'req-B' }
  const seenA: unknown[] = []
  const seenB: unknown[] = []

  const pendingA = server.renderToString(server.View, {
    appTarget: targetA,
    install() {
      const current = server.getCurrentAppTarget()
      server.provideContext(server.InstalledCtx, () => `installed-${current?.id}`)
    },
    props: {
      gate: gateA,
      onRoot: (t: unknown) => seenA.push(t),
      onChild: (t: unknown) => seenA.push(t),
    },
  })
  const pendingB = server.renderToString(server.View, {
    appTarget: targetB,
    install() {
      const current = server.getCurrentAppTarget()
      server.provideContext(server.InstalledCtx, () => `installed-${current?.id}`)
    },
    props: {
      gate: gateB,
      onRoot: (t: unknown) => seenB.push(t),
      onChild: (t: unknown) => seenB.push(t),
    },
  })

  // Resolve B before A to ensure interleaved async execution keeps targets isolated
  releaseB()
  await Promise.resolve()
  releaseA()

  const [htmlA, htmlB] = await Promise.all([pendingA, pendingB])
  expect(seenA).toEqual([targetA, targetA])
  expect(seenB).toEqual([targetB, targetB])
  expect(htmlA).toContain('req-A:installed-req-A')
  expect(htmlB).toContain('req-B:installed-req-B')

  // Default auto-generated appTarget must be non-null and distinct across concurrent renders
  let defaultTarget1: unknown = null
  let defaultTarget2: unknown = null
  await Promise.all([
    server.renderToString(server.View, {
      props: { gate: Promise.resolve(), onRoot: (t: unknown) => (defaultTarget1 = t) },
    }),
    server.renderToString(server.View, {
      props: { gate: Promise.resolve(), onRoot: (t: unknown) => (defaultTarget2 = t) },
    }),
  ])
  expect(defaultTarget1).not.toBeNull()
  expect(defaultTarget2).not.toBeNull()
  expect(defaultTarget1).not.toBe(defaultTarget2)

  // Concurrent renderToReadableStream also isolates appTarget & install
  const streamTarget1 = { id: 'stream-1' }
  const streamTarget2 = { id: 'stream-2' }
  const [stream1, stream2] = await Promise.all([
    server.renderToReadableStream(server.View, {
      appTarget: streamTarget1,
      install() {
        const current = server.getCurrentAppTarget()
        server.provideContext(server.InstalledCtx, () => `stream-${current?.id}`)
      },
      props: { gate: Promise.resolve() },
    }),
    server.renderToReadableStream(server.View, {
      appTarget: streamTarget2,
      install() {
        const current = server.getCurrentAppTarget()
        server.provideContext(server.InstalledCtx, () => `stream-${current?.id}`)
      },
      props: { gate: Promise.resolve() },
    }),
  ])
  const [streamHtml1, streamHtml2] = await Promise.all([
    readStreamText(stream1),
    readStreamText(stream2),
  ])
  expect(streamHtml1).toContain('stream-1:stream-stream-1')
  expect(streamHtml2).toContain('stream-2:stream-stream-2')

  // hydrateRoot injects its own container as appTarget
  const hydrateSource = `
    import { getCurrentAppTarget } from '@rue-js/rue/internal/app'
    export { getCurrentAppTarget }
    const Inner = props => {
      props.onChild?.(getCurrentAppTarget())
      return <p>hydrated</p>
    }
    export const View = props => {
      props.onRoot?.(getCurrentAppTarget())
      return <section><Inner onChild={props.onChild} /></section>
    }
  `
  const hydrateServer = compileNodePlan(hydrateSource, 'server')
  const hydrateBrowser = compileNodePlan(hydrateSource, 'hydrate')
  const renderedHtml = await hydrateServer.renderToString(hydrateServer.View)

  const host1 = document.createElement('div')
  const host2 = document.createElement('div')
  host1.innerHTML = renderedHtml
  host2.innerHTML = renderedHtml

  const hydrateSeen1: unknown[] = []
  const hydrateSeen2: unknown[] = []
  const handle1 = hydrateBrowser.hydrateRoot(host1, hydrateBrowser.View, {
    props: {
      onRoot: (t: unknown) => hydrateSeen1.push(t),
      onChild: (t: unknown) => hydrateSeen1.push(t),
    },
  })
  const handle2 = hydrateBrowser.hydrateRoot(host2, hydrateBrowser.View, {
    props: {
      onRoot: (t: unknown) => hydrateSeen2.push(t),
      onChild: (t: unknown) => hydrateSeen2.push(t),
    },
  })
  await Promise.all([handle1.ready, handle2.ready])
  expect(hydrateSeen1).toEqual([host1, host1])
  expect(hydrateSeen2).toEqual([host2, host2])
  expect(hydrateBrowser.getCurrentAppTarget()).toBeNull()
  handle1.unmount()
  handle2.unmount()
})
