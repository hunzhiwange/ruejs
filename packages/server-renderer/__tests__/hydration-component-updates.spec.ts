// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { mountCompiledFixture } from '../../runtime/__tests__/compiled-component-test-utils'
import { compileNodePlan } from '../../runtime/__tests__/node-plan-test-utils'
import { setReactiveScheduling } from '../../runtime/src/runtime-core/compiled'

const source = `
import { ref, watch, onUpdated, onBeforeUpdate } from '@rue-js/rue'
export const name = ref('A')
export const unrelated = ref(0)
export const reads = []
export const hooks = []
function read(value) { reads.push(value); return value }
const Child = p => {
  onBeforeUpdate(() => hooks.push('child:before:' + document.querySelector('b').textContent))
  onUpdated(() => hooks.push('child:after:' + document.querySelector('b').textContent))
  return <b>{p.name}</b>
}
export const View = () => {
  const count = ref(0)
  watch(unrelated, () => hooks.push('watch'))
  onBeforeUpdate(() => hooks.push('before:' + document.querySelector('button').textContent))
  onUpdated(() => hooks.push('after:' + document.querySelector('button').textContent))
  return <div><button onClick={() => count.value++}>{count.value}</button><Child name={read(name.value)} /></div>
}`

afterEach(() => {
  document.body.replaceChildren()
  setReactiveScheduling('frame')
})

it.each(['mount', 'hydrate'])(
  'tracks the first child props read and batches %s hooks around DOM updates',
  async mode => {
    const host = document.body
    let app
    let dispose
    if (mode === 'mount') {
      const fixture = mountCompiledFixture(source, { host })
      app = fixture.exports
      dispose = fixture.dispose
    } else {
      const server = compileNodePlan(source, 'server')
      host.innerHTML = await server.renderToString(server.View)
      expect([server.reads, server.hooks]).toEqual([['A'], []])
      app = compileNodePlan(source, 'hydrate')
      const root = app.hydrateRoot(host, app.View)
      await root.ready
      dispose = () => root.unmount()
    }
    try {
      expect([host.textContent, app.reads, app.hooks]).toEqual(['0A', ['A'], []])
      app.unrelated.value++
      await vi.waitFor(() => expect(app.hooks).toEqual(['watch']))
      app.hooks.length = 0
      host.querySelector('button')!.click()
      await vi.waitFor(() => expect(app.hooks).toEqual(['before:0', 'after:1']))
      expect(app.reads).toEqual(['A'])
      app.hooks.length = 0
      app.name.value = 'B'
      await vi.waitFor(() => expect(host.textContent).toBe('1B'))
      expect(app.reads).toEqual(['A', 'B'])
      expect(app.hooks.filter((event: string) => event.startsWith('child:'))).toEqual([
        'child:before:A',
        'child:after:B',
      ])
      if (mode === 'hydrate') expect(app.hooks.at(-1)).toBe('after:1')
    } finally {
      dispose()
    }
  },
)

it('drops a queued updated hook when its hydrated component unmounts', async () => {
  const fixture = `
    import { ref, onBeforeUpdate, onUpdated } from '@rue-js/rue'
    export const events = []
    export const View = props => {
      const count = ref(0)
      onBeforeUpdate(() => { events.push('before'); props.stop() })
      onUpdated(() => events.push('after'))
      return <button onClick={() => count.value++}>{count.value}</button>
    }`
  const server = compileNodePlan(fixture, 'server')
  const app = compileNodePlan(fixture, 'hydrate')
  const host = document.body
  host.innerHTML = await server.renderToString(server.View)
  const root = app.hydrateRoot(host, app.View, { props: { stop: () => root.unmount() } })
  await root.ready
  host.querySelector('button')!.click()
  await vi.waitFor(() => expect(root.disposed).toBe(true))
  expect([host.textContent, app.events]).toEqual(['', ['before']])
})
