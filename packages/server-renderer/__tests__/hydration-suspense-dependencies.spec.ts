// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

async function hydrate(view: string) {
  const source = `
    import { Suspense, signal } from '@rue-js/rue'
    export { nextTick } from '@rue-js/rue'
    export const events = []
    export const show = signal(false)
    export let releaseOuter, releaseDeep, rejectDeep
    const Outer = async () => {
      if (clientSide) await new Promise(r => releaseOuter = r)
      return <Deep/>
    }
    const Deep = async () => {
      if (clientSide) await new Promise((r, j) => { releaseDeep = r; rejectDeep = j })
      events.push('deep')
      return <button>ready</button>
    }
    ${view}
  `
  const server = compileNodePlan(source.replaceAll('clientSide', 'false'), 'server')
  const client = compileNodePlan(source.replaceAll('clientSide', 'true'), 'hydrate')
  const host = document.createElement('div')
  host.innerHTML = await server.renderToString(server.View)
  const button = host.querySelector('button')
  const root = client.hydrateRoot(host, client.View)
  return { host, client, root, button }
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const hooks = `onPending={() => events.push('pending')} onResolve={() => events.push('resolve')}
  onReject={() => events.push('reject')} onFallback={() => events.push('fallback')}`
const dynamic = `export const View = () => <div>{show.get()
  ? <Suspense ${hooks} timeout={100} fallback={<i>waiting</i>}><b>prefix</b><Outer/></Suspense>
  : <b>first</b>}</div>`

it('preserves the server node while both levels of async setup complete', async () => {
  const { host, client, root, button } = await hydrate(`export const View = () =>
    <Suspense ${hooks} fallback={<i>waiting</i>}><Outer/></Suspense>`)
  client.releaseOuter()
  await tick()
  expect(client.events).toEqual(['pending'])
  expect(host.querySelector('button')).toBe(button)
  client.releaseDeep()
  await root.ready
  expect(client.events).toEqual(['pending', 'deep', 'resolve'])
  expect(host.querySelector('button')).toBe(button)
  root.unmount()
})

it('shows only fallback for a new boundary and waits for its late dependency', async () => {
  const { host, client, root } = await hydrate(dynamic)
  await root.ready
  client.show.set(true)
  await client.nextTick()
  const ready = root.ready
  expect(host.textContent).toBe('waiting')
  client.releaseOuter()
  await tick()
  expect(host.textContent).toBe('waiting')
  expect(client.events).toEqual(['pending', 'fallback'])
  client.releaseDeep()
  await ready
  expect(host.textContent).toBe('prefixready')
  expect(client.events).toEqual(['pending', 'fallback', 'deep', 'resolve'])
  root.unmount()
})

it.each([false, true])('propagates nested pending only with suspensible (%s)', async propagate => {
  const { client, root } = await hydrate(`export const View = () =>
    <Suspense onPending={() => events.push('outer')}><div>
      <Suspense suspensible={${propagate}} onPending={() => events.push('inner')}><Deep/></Suspense>
    </div></Suspense>`)
  expect(client.events.slice().sort()).toEqual(propagate ? ['inner', 'outer'] : ['inner'])
  client.releaseDeep()
  await root.ready
  root.unmount()
})

it('settles a removed boundary and ignores its late failure', async () => {
  const { host, client, root } = await hydrate(dynamic)
  client.show.set(true)
  await client.nextTick()
  client.releaseOuter()
  await tick()
  const ready = root.ready
  client.show.set(false)
  await client.nextTick()
  await ready
  client.rejectDeep(new Error('obsolete'))
  await tick()
  expect(client.events).toEqual(['pending', 'fallback'])
  expect(host.textContent).toBe('first')
  root.unmount()
})

it('reports the active failure once and rejects ready', async () => {
  const { client, root } = await hydrate(dynamic)
  client.show.set(true)
  await client.nextTick()
  client.releaseOuter()
  await tick()
  const error = new Error('failed')
  client.rejectDeep(error)
  await expect(root.ready).rejects.toBe(error)
  expect(client.events).toEqual(['pending', 'fallback', 'reject'])
})

it('delays fallback on an already resolved boundary', async () => {
  const { host, client, root } = await hydrate(`export const View = () =>
    <Suspense ${hooks} timeout={100} fallback={<i>waiting</i>}>
      <b>prefix</b>{show.get() ? <Deep/> : <i>initial</i>}
    </Suspense>`)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    client.show.set(true)
    await client.nextTick()
    await vi.advanceTimersByTimeAsync(99)
    expect(host.textContent).toBe('prefix')
    await vi.advanceTimersByTimeAsync(1)
    expect(host.textContent).toBe('waiting')
    client.releaseDeep()
    await root.ready
    expect(host.textContent).toBe('prefixready')
  } finally {
    root.unmount()
    vi.useRealTimers()
  }
})
