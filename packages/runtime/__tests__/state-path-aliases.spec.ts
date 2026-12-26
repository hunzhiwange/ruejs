// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { ReactiveEffectRuntime } from '../src/runtime-core/reactive-kernel/effect'
import { createSignal } from '../src/runtime-core/reactive-kernel/signal'
import { setReactiveScheduling } from '../src/runtime-core/compiled'
import { mountCompiledFixture } from './compiled-component-test-utils'

it('follows shared objects from either path and rebinds after branch and root replacement', () => {
  const runtime = new ReactiveEffectRuntime()
  runtime.setScheduling('sync')
  const shared = { n: 0 }
  const unrelated = vi.fn(() => 9)
  const state = createSignal(runtime, {
    a: shared,
    b: shared,
    get other() {
      return unrelated()
    },
  })
  const seen: unknown[] = []
  runtime.createEffect(() => {
    seen.push(state.getPath('b.n'))
  })
  runtime.createEffect(() => {
    state.getPath('other')
  })
  state.setPath('a.n', 1)
  expect(seen).toEqual([0, 1])
  const pairs: unknown[][] = []
  runtime.createEffect(() => {
    pairs.push([state.getPath('a.n'), state.getPath('b.n')])
  })
  state.setPath('b.n', 2)
  state.setPath('a', { n: 5 })
  state.setPath('a.n', 6)
  state.setPath('a', shared)
  state.setPath('a.n', 3)
  expect(pairs).toEqual([
    [1, 1],
    [2, 2],
    [5, 2],
    [6, 2],
    [2, 2],
    [3, 3],
  ])
  expect(seen).toEqual([0, 1, 2, 3])
  expect(unrelated).toHaveBeenCalledTimes(1)
  const next = { n: 3 }
  state.set({ a: next, b: next, other: 9 })
  state.setPath('a.n', 4)
  expect(seen).toEqual([0, 1, 2, 3, 4])
  state.dispose()
})

it('notifies descendant observers through a cycle and array observers through an alias', () => {
  const runtime = new ReactiveEffectRuntime()
  runtime.setScheduling('sync')
  const shared = {
    rows: [0, 1],
    get self() {
      return this
    },
  }
  const state = createSignal(runtime, { a: shared, b: shared })
  const reads = vi.fn()
  runtime.createEffect(() => {
    state.trackPath('b.self', true)
    reads()
  })
  const seen: unknown[][] = []
  runtime.createEffect(() => {
    seen.push([state.getPath('b.rows.length'), state.getPath('b.rows.1')])
  })
  state.setPath('a.self.rows.length', 1)
  state.setPath('a.rows.1', 5)
  expect(seen).toEqual([
    [2, 1],
    [1, undefined],
    [2, 5],
  ])
  expect(reads).toHaveBeenCalledTimes(3)
  state.dispose()
})

it('publishes a missing intermediate container through its observed alias', () => {
  const runtime = new ReactiveEffectRuntime()
  runtime.setScheduling('sync')
  const shared = {}
  const state = createSignal(runtime, { a: shared, b: shared })
  const seen: unknown[] = []
  runtime.createEffect(() => {
    seen.push(state.getPath('b.profile'))
  })
  state.setPath('a.profile.name', 'Lin')
  expect(seen).toEqual([undefined, { name: 'Lin' }])
  state.dispose()
})

it('updates compiled DOM through an unobserved alias for assignment, deletion and array mutation', () => {
  const app = mountCompiledFixture(`
    import { useState } from '@rue-js/rue'
    export let increment, remove, reverse
    export let getterCalls = 0
    export function View() {
      const shared = { n: 0, rows: [0, 1] }
      const [state] = useState({ get a() { getterCalls++; return shared }, b: shared })
      increment = () => state.a.n++
      remove = () => delete state.a.n
      reverse = () => state.a.rows.reverse()
      return <p>{state.b.n}/{state.b.rows[0]}</p>
    }
  `)
  try {
    expect(app.host.textContent).toBe('0/0')
    app.exports.increment()
    expect(app.host.textContent).toBe('1/0')
    expect(app.exports.remove()).toBe(true)
    expect(app.host.textContent).toBe('/0')
    app.exports.reverse()
    expect(app.host.textContent).toBe('/1')
    expect(app.exports.getterCalls).toBe(3)
  } finally {
    app.dispose()
    setReactiveScheduling('frame')
  }
})
