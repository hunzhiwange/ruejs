// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const roots: Array<{ unmount(): void }> = []
afterEach(() => {
  while (roots.length) roots.pop()!.unmount()
  document.body.replaceChildren()
})

async function prepare(view: string) {
  const source = `
    import { KeepAlive, Teleport, signal, onActivated, onDeactivated, onUnmounted } from '@rue-js/rue'
    export const show = signal(true)
    ${view}`
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const host = document.body.appendChild(document.createElement('main'))
  host.innerHTML = await server.renderToString(server.View)
  const hydrate = () => {
    const root = client.hydrateRoot(host, client.View)
    roots.push(root)
    return root
  }
  return { host, client, hydrate }
}

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

it('parks the complete range and restores the original button using the latest props', async () => {
  const first = document.body.appendChild(document.createElement('aside'))
  const second = document.body.appendChild(document.createElement('footer'))
  const { host, client, hydrate } = await prepare(`
    export const target = signal('aside'), disabled = signal(false)
    export const View = () => <KeepAlive>{show.get()
      ? <section><Teleport to={target.get()} disabled={disabled.get()}><button/></Teleport></section>
      : <p>closed</p>}</KeepAlive>`)
  const button = host.querySelector('button')
  await hydrate().ready
  expect(first.querySelector('button')).toBe(button)
  client.show.set(false)
  await frame()
  expect(first.childNodes).toHaveLength(0)
  client.target.set('footer')
  await frame()
  expect(second.childNodes).toHaveLength(0)
  client.show.set(true)
  await frame()
  expect(second.querySelector('button')).toBe(button)
  client.show.set(false)
  await frame()
  client.disabled.set(true)
  await frame()
  client.show.set(true)
  await frame()
  expect(host.querySelector('button')).toBe(button)
  expect(second.childNodes).toHaveLength(0)
})

it('keeps a Teleport first mounted inside an inactive branch offline until activation', async () => {
  const target = document.body.appendChild(document.createElement('aside'))
  const { client, hydrate } = await prepare(`
    export const open = signal(false)
    export const View = () => <KeepAlive>{show.get()
      ? <section>{open.get() ? <Teleport to="aside"><button/></Teleport> : null}</section>
      : <p>closed</p>}</KeepAlive>`)
  await hydrate().ready
  client.show.set(false)
  await frame()
  client.open.set(true)
  await frame()
  expect(target.childNodes).toHaveLength(0)
  client.show.set(true)
  await frame()
  expect(target.querySelector('button')).toBeTruthy()
})

it('deactivates only the active nested branch before final unmount', async () => {
  const { client, hydrate } = await prepare(`
    export const events = []
    const Child = p => {
      onActivated(() => events.push(p.id + '+'))
      onDeactivated(() => events.push(p.id + '-'))
      onUnmounted(() => events.push(p.id + '!'))
      return <input/>
    }
    export const View = () => <KeepAlive><section><KeepAlive>{show.get()
      ? <Child id="a"/> : <Child id="b"/>}</KeepAlive></section></KeepAlive>`)
  const root = hydrate()
  await root.ready
  client.show.set(false)
  await frame()
  root.unmount()
  expect(client.events).toEqual(['a+', 'a-', 'b+', 'b-', 'a!', 'b!'])
})

it.each(['include', 'exclude', 'max'])('evicts the offline input when %s changes', async rule => {
  const allowed = rule === 'include' ? 'A,B' : rule === 'exclude' ? '' : 2
  const { host, client, hydrate } = await prepare(`
    export const rule = signal(${JSON.stringify(allowed)})
    export const View = () => <KeepAlive cacheName={show.get() ? 'A' : 'B'} ${rule}={rule.get()}>
      {show.get() ? <input value="initial"/> : <i>B</i>}</KeepAlive>`)
  await hydrate().ready
  const input = host.querySelector('input')!
  input.value = 'edit'
  client.show.set(false)
  await frame()
  client.show.set(true)
  await frame()
  expect(host.querySelector('input')).toBe(input)
  expect(input.value).toBe('edit')
  client.show.set(false)
  await frame()
  const active = host.querySelector('i')
  client.rule.set(rule === 'include' ? 'B' : rule === 'exclude' ? 'A' : 1)
  await frame()
  expect(host.querySelector('i')).toBe(active)
  client.rule.set(allowed)
  await frame()
  client.show.set(true)
  await frame()
  expect(host.querySelector('input')).not.toBe(input)
  expect(host.querySelector('input')?.value).toBe('initial')
})

it.each(['late', 'missing', 'unmounted'])(
  'resolves a deferred target after mount (%s)',
  async state => {
    const { host, hydrate } = await prepare(`
    export const View = () => <Teleport to="aside" defer><button/></Teleport>`)
    const button = host.querySelector('button')
    expect(button).toBeTruthy()
    const root = hydrate()
    if (state === 'unmounted') root.unmount()
    const target = document.createElement('aside')
    if (state !== 'missing') document.body.appendChild(target)
    await root.ready
    expect(target.querySelector('button')).toBe(state === 'late' ? button : null)
    expect(host.querySelector('button')).toBeNull()
  },
)
