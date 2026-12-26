import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { signal, watchPath, type SignalHandle } from '@rue-js/rue'
import { signal as rootSignal } from '../src/runtime-core/compiled'
import * as runtime from '@rue-js/runtime'
import * as reactive from '../src/compiler-runtime/entries/reactive'
import { mountCompiledFixture } from './compiled-component-test-utils'

beforeEach(() => runtime.setReactiveScheduling('sync'))
afterEach(() => runtime.setReactiveScheduling('frame'))

it('watches a public signal across root replacement and stops on dispose', ({ onTestFinished }) => {
  const state: SignalHandle<{ n: number }> = signal({ n: 1 })
  onTestFinished(() => state.dispose())
  const seen: unknown[] = []
  const watcher = watchPath(state, ['n'], value => seen.push(value))
  onTestFinished(() => watcher.dispose())
  state.set({ n: 2 })
  expect(seen).toEqual([2])
  watcher.dispose()
  state.set({ n: 3 })
  expect(seen).toEqual([2])
})

it('tracks alias writes once and keeps dotted keys and untracked reads separate', ({
  onTestFinished,
}) => {
  const shared = { n: 1 }
  const state = runtime.signal({ a: shared, b: shared, 'a.n': 7 })
  onTestFinished(() => state.dispose())
  const seen: unknown[] = []
  const watcher = runtime.watchPath(state, 'b.n', value => seen.push(value))
  onTestFinished(() => watcher.dispose())
  const read = vi.fn(() => [state.getPath(['a.n']), state.peekPath('a.n')])
  const effect = runtime.effect(read)
  onTestFinished(() => effect.dispose())
  state.setPath('a.n', 2)
  state.updatePath(['b', 'n'], n => Number(n) + 1)
  expect(read).toHaveBeenCalledTimes(1)
  state.setPath(['a.n'], 8)
  expect(read).toHaveBeenCalledTimes(2)
  expect(read).toHaveLastReturnedWith([8, 3])
  expect(seen).toEqual([2, 3])
})

it('uses the path-aware signal at the compiled public import and keeps compiler slots compact', ({
  onTestFinished,
}) => {
  expect(reactive.signal).toBe(signal)
  const slot = reactive._$compiledSignal(1)
  onTestFinished(() => slot.dispose())
  expect(slot).not.toHaveProperty('getPath')
  const state = reactive.signal(
    { n: 1 },
    { equals: (a, b) => Math.floor(a.n / 10) === Math.floor(b.n / 10) },
  )
  onTestFinished(() => state.dispose())
  const seen: unknown[] = []
  const watcher = reactive.watchPath(state, ['n'], n => seen.push(n))
  onTestFinished(() => watcher.dispose())
  state.set({ n: 2 })
  expect(state.get().n).toBe(2)
  expect(seen).toEqual([])
  state.set({ n: 10 })
  expect(seen).toEqual([10])
})

it('notifies once for each compiled member write', ({ onTestFinished }) => {
  const app = mountCompiledFixture(`
    import { useState, watch } from '@rue-js/rue'
    export const seen = []
    export let increment
    export function View() {
      const [state] = useState({ n: 1 })
      watch(() => state.n, value => seen.push(value), { flush: 'sync' })
      increment = () => state.n++
      return <p>{state.n}</p>
    }
  `)
  onTestFinished(() => app.dispose())
  app.exports.increment()
  app.exports.increment()
  expect(app.exports.seen).toEqual([2, 3])
})

it.for(['root', 'path', 'compiler slot'] as const)(
  'isolates %s comparisons while tracking reads after the write',
  (kind, { onTestFinished }) => {
    const side = reactive.ref(0)
    const options = {
      equals(previous: { n: number }, next: { n: number }) {
        void side.value
        return previous.n % 2 === next.n % 2
      },
    }
    const state = signal({ n: 0 }, options)
    const slot = rootSignal({ n: 0 }, options)
    onTestFinished(() => state.dispose())
    onTestFinished(() => slot.dispose())
    const seen: number[] = []
    const reader = runtime.effect(() => {
      seen.push(kind === 'compiler slot' ? slot.get().n : Number(state.getPath('n')))
    })
    onTestFinished(() => reader.dispose())
    const tracked = reactive.ref(0)
    let writes = 0
    const writer = reactive.effect(() => {
      writes++
      const n = writes * 2 - 1
      if (kind === 'path') state.setPath('n', n)
      else if (kind === 'root') state.set({ n })
      else slot.set({ n })
      void tracked.value
    })
    onTestFinished(() => writer.dispose())
    side.value++
    expect(writes).toBe(1)
    tracked.value++
    expect(writes).toBe(2)
    expect(seen).toEqual([0, 1])
  },
)

it('restores tracking after nested and throwing comparisons', ({ onTestFinished }) => {
  const side = signal(0)
  const inner = rootSignal(0, {
    equals: () => {
      side.get()
      throw new Error('comparison failed')
    },
  })
  const outer = signal(0, {
    equals: () => {
      inner.set(1)
      side.get()
      return false
    },
  })
  onTestFinished(() => side.dispose())
  onTestFinished(() => inner.dispose())
  onTestFinished(() => outer.dispose())
  const read = vi.fn(() => inner.get())
  const reader = runtime.effect(read)
  onTestFinished(() => reader.dispose())
  const writer = runtime.effect(() => {
    outer.set(1)
    side.get()
  })
  onTestFinished(() => writer.dispose())
  expect(read).toHaveBeenCalledTimes(2)
  side.set(1)
  expect(read).toHaveBeenCalledTimes(3)
})
