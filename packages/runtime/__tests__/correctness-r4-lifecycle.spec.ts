import { afterEach, expect, it, vi } from 'vitest'
import { createIslandContainerHtml, startRueIslandLoader } from '../src/island'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { mountCompiledFixture } from './compiled-component-test-utils'
import { compileNodePlan } from './node-plan-test-utils'

afterEach(() => {
  document.body.replaceChildren()
  setReactiveScheduling('frame')
})

it('does not replay into another app while the island module loads', async () => {
  const root = document.body.appendChild(document.createElement('main'))
  const other = document.body.appendChild(document.createElement('aside'))
  root.innerHTML = createIslandContainerHtml({
    id: 'pending',
    component: 'Control',
    entry: 'local',
    hydrate: 'interaction',
    interaction: 'click',
    html: '<button>Open</button>',
  })
  const island = root.firstElementChild!
  const ready = new Promise<void>(resolve =>
    island.addEventListener('rue:hydrate', () => resolve(), { once: true }),
  )
  const click = vi.fn()
  other.addEventListener('click', click)
  let release!: () => void
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const stop = startRueIslandLoader({
    root,
    resolveModule: async () => {
      await gate
      return { mount() {} }
    },
  })
  try {
    const button = root.querySelector('button')!
    button.click()
    expect(island.getAttribute('data-rue-status')).toBe('loading')
    other.append(button)
    release()
    await ready
    await Promise.resolve()
    expect(click).not.toHaveBeenCalled()
  } finally {
    stop()
  }
})

it('runs client updated hooks child first after a parent change', async () => {
  const app = compileNodePlan(
    `
    import { ref, onUpdated } from '@rue-js/rue'
    export const events = [], value = ref('A')
    const Child = p => {
      onUpdated(() => events.push('child'))
      return <b>{p.name}</b>
    }
    export const View = () => {
      onUpdated(() => events.push('parent'))
      return <div>{value.value}<Child name={value.value}/></div>
    }`,
    'hydrate',
  )
  const root = app.mountClaimRoot(document.body, app.View)
  try {
    await root.ready
    app.value.value = 'B'
    await vi.waitFor(() => expect(document.body.textContent).toBe('BB'))
    expect(app.events).toEqual(['child', 'parent'])
  } finally {
    root.unmount()
  }
})

it('keeps the live button operational after a removed child resolves', async () => {
  const app = compileNodePlan(
    `
    import { signal } from '@rue-js/rue'
    export { nextTick } from '@rue-js/rue'
    export const show = signal(true)
    const Child = async p => { await p.gate; p.done(); return <i>old</i> }
    export const View = p => {
      const count = signal(0)
      return <div>{show.get() ? <Child gate={p.gate} done={p.done}/> : <button onClick={() => count.set(count.get()+1)}>{count.get()}</button>}</div>
    }`,
    'hydrate',
  )
  let release!: () => void
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const done = vi.fn()
  const host = document.body
  const root = app.mountClaimRoot(host, app.View, { props: { gate, done } })
  try {
    app.show.set(false)
    await root.ready
    const button = host.querySelector('button')!
    release()
    await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1))
    button.click()
    await app.nextTick()
    expect(root.disposed).toBe(false)
    expect(host.querySelector('button')).toBe(button)
    expect(host.textContent).toBe('1')
  } finally {
    root.unmount()
  }
})

it('removes the outgoing conditional branch even when its cleanup throws', async () => {
  const fixture = mountCompiledFixture(`
    import { ref, onUnmounted, onError } from '@rue-js/rue'
    export const show = ref(true), events = []
    export const unsubscribe = onError(error => events.push(error.message))
    const Old = () => {
      onUnmounted(() => { events.push('cleanup'); throw Error('cleanup failed') })
      return <i>old</i>
    }
    export const View = () => {
      return <div>{show.value ? <Old/> : <b>new</b>}</div>
    }`)
  try {
    expect(fixture.host.textContent).toBe('old')
    fixture.exports.show.value = false
    await fixture.flush()
    expect(fixture.exports.events).toEqual(['cleanup', 'cleanup failed'])
    expect(fixture.host.querySelector('i')).toBeNull()
  } finally {
    fixture.exports.unsubscribe()
    fixture.dispose()
  }
})
