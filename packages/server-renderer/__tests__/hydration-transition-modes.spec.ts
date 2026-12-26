// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'

const roots: Array<{ unmount(): void }> = []
afterEach(() => {
  while (roots.length) roots.pop()!.unmount()
  document.body.replaceChildren()
})

async function hydrate(mode: string, alternate = '<B/>', appear = false) {
  const source = `
    import { Transition, signal, onUnmounted } from '@rue-js/rue'
    export const show = signal(true), events = [], disposed = [], finish = {}
    const hook = name => (el, done) => { events.push(name); finish[name] = done }
    const A = () => { onUnmounted(() => disposed.push('A')); return <b>A</b> }
    const B = () => { onUnmounted(() => disposed.push('B')); return <i>B</i> }
    export const View = () => <Transition mode="${mode}" css={false} appear={${appear}}
      onEnter={hook('enter')} onAfterEnter={() => events.push('afterEnter')}
      onLeave={hook('leave')} onAfterLeave={() => events.push('afterLeave')}
      onEnterCancelled={() => events.push('cancelEnter')} onLeaveCancelled={() => events.push('cancelLeave')}
      onAppear={(el, done) => { events.push('appear'); done() }} onAfterAppear={() => events.push('afterAppear')}>
      {show.get() ? <A/> : ${alternate}}</Transition>`
  const server = compileNodePlan(source, 'server')
  const client = compileNodePlan(source, 'hydrate')
  const host = document.body.appendChild(document.createElement('main'))
  host.innerHTML = await server.renderToString(server.View)
  const root = client.hydrateRoot(host, client.View)
  roots.push(root)
  await root.ready
  const select = async (value: boolean) => {
    client.show.set(value)
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  }
  return { client, host, root, select }
}

it('starts an in-out leave only after the new branch finishes entering', async () => {
  const { client, host, select } = await hydrate('in-out')
  await select(false)
  expect(client.events).toEqual(['enter'])
  expect(host.querySelectorAll('b, i')).toHaveLength(2)
  client.finish.enter()
  expect(client.events).toEqual(['enter', 'afterEnter', 'leave'])
  client.finish.leave()
  expect(host.textContent).toBe('B')
  expect(client.disposed).toEqual(['A'])
})

it('mounts an out-in branch after the outgoing range has been released', async () => {
  const { client, host, select } = await hydrate('out-in')
  await select(false)
  expect([host.textContent, client.events]).toEqual(['A', ['leave']])
  client.finish.leave()
  expect([host.textContent, client.events]).toEqual(['B', ['leave', 'afterLeave', 'enter']])
})

it.each(['default', 'in-out', 'out-in'])(
  'releases superseded %s ranges exactly once',
  async mode => {
    const { client, host, root, select } = await hydrate(mode)
    await select(false)
    const stale = { ...client.finish }
    await select(true)
    const events = [...client.events]
    stale.enter?.()
    stale.leave?.()
    expect(client.events).toEqual(events)
    client.finish.enter?.()
    client.finish.leave?.()
    expect(host.textContent).toBe('A')
    root.unmount()
    expect(client.disposed.sort()).toEqual(mode === 'out-in' ? ['A', 'A'] : ['A', 'A', 'B'])
  },
)

it('cancels overlapping phases before late completions can deliver success', async () => {
  const { client, root, select } = await hydrate('default')
  await select(false)
  root.unmount()
  client.finish.enter()
  client.finish.leave()
  expect(client.events).toEqual(['enter', 'leave', 'cancelEnter', 'cancelLeave'])
  expect(client.disposed.sort()).toEqual(['A', 'B'])
})

it('handles synchronous appear and advances in-out when the incoming range is empty', async () => {
  const { client, host, select } = await hydrate('in-out', 'null', true)
  expect(client.events).toEqual(['appear', 'afterAppear'])
  await select(false)
  expect(client.events).toEqual(['appear', 'afterAppear', 'leave'])
  client.finish.leave()
  expect(host.textContent).toBe('')
  await select(true)
  client.finish.enter()
  expect(host.textContent).toBe('A')
  expect(client.events.slice(-2)).toEqual(['enter', 'afterEnter'])
})
