import { afterEach, beforeEach, expect, expectTypeOf, it, vi } from 'vitest'
import { signal, watch, type SignalHandle } from '@rue-js/rue'
import { signal as rootSignal } from '../src/runtime-core/compiled'
import * as runtime from '@rue-js/runtime'
import * as reactive from '../src/compiler-runtime/entries/reactive'
import { mountCompiledFixture } from './compiled-component-test-utils'

beforeEach(() => runtime.setReactiveScheduling('sync'))
afterEach(() => runtime.setReactiveScheduling('frame'))

it('keeps path tracking and notification methods internal to the kernel', () => {
  type InternalPathMethod =
    | 'resolvePath'
    | 'readTrackedPath'
    | 'trackPath'
    | 'mutatePath'
    | 'mutateObservedPath'
    | 'notifyPathMutation'
    | 'triggerPath'

  expectTypeOf<Extract<InternalPathMethod, keyof SignalHandle<number>>>().toBeNever()
  expectTypeOf<ReturnType<typeof signal<number>>>().toEqualTypeOf<SignalHandle<number>>()
  expectTypeOf<ReturnType<typeof runtime.createSignal<number>>>().toEqualTypeOf<
    SignalHandle<number>
  >()
})

it('watches a public signal across root replacement and stops on dispose', ({ onTestFinished }) => {
  const state: SignalHandle<{ n: number }> = signal({ n: 1 })
  onTestFinished(() => state.dispose())
  expect(state).not.toHaveProperty('mutatePath')
  const seen: unknown[] = []
  const watcher = watch(
    () => state.getPath(['n']),
    value => seen.push(value),
  )
  onTestFinished(() => watcher.dispose())
  state.set({ n: 2 })
  expect(seen).toEqual([2])
  watcher.dispose()
  state.set({ n: 3 })
  expect(seen).toEqual([2])
})

it.for(['default', 'Object.is'] as const)(
  'preserves shared references and notifies alias watchers with %s equality',
  (equality, { onTestFinished }) => {
    const shared = { n: 1 }
    const root = { a: shared, b: shared, 'a.n': 7 }
    const state =
      equality === 'default' ? runtime.signal(root) : runtime.signal(root, { equals: Object.is })
    onTestFinished(() => state.dispose())
    const seen: unknown[] = []
    const watcher = runtime.watch(
      () => state.getPath('b.n'),
      value => seen.push(value),
    )
    onTestFinished(() => watcher.dispose())
    const read = vi.fn(() => [state.getPath(['a.n']), state.peekPath('a.n')])
    const effect = runtime.effect(read)
    onTestFinished(() => effect.dispose())
    state.setPath('a.n', 2)
    expect(state.peek()).toBe(root)
    expect(root.a).toBe(shared)
    expect(root.b).toBe(shared)
    expect(shared.n).toBe(2)
    state.updatePath(['b', 'n'], n => Number(n) + 1)
    expect(read).toHaveBeenCalledTimes(1)
    state.setPath(['a.n'], 8)
    expect(read).toHaveBeenCalledTimes(2)
    expect(read).toHaveLastReturnedWith([8, 3])
    expect(seen).toEqual([2, 3])
  },
)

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
  const watcher = reactive.watch(
    () => state.getPath(['n']),
    n => seen.push(n),
  )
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

it.for(['compare paths', 'refresh bindings'] as const)(
  'isolates accessor reads when root writes %s',
  (mode, { onTestFinished }) => {
    const side = signal(1)
    const tracked = signal(0)
    const make = () => ({
      get label() {
        return side.get()
      },
    })
    const state = signal(make(), mode === 'refresh bindings' ? { equals: () => true } : undefined)
    const seen: unknown[] = []
    const reader = runtime.effect(() => {
      seen.push(state.getPath('label'))
    })
    let writes = 0
    const writer = runtime.effect(() => {
      writes++
      state.set(make())
      tracked.get()
    })
    onTestFinished(() => {
      writer.dispose()
      reader.dispose()
      state.dispose()
      tracked.dispose()
      side.dispose()
    })
    side.set(2)
    expect(writes).toBe(1)
    expect(seen).toEqual([1, 2])
    tracked.set(1)
    expect(writes).toBe(2)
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

it('N05 delivers descendant writes once and respects path depth and disposal', ({
  onTestFinished,
}) => {
  const state = signal({ user: { n: 1, nested: { n: 0 } }, other: 0 })
  const read = vi.fn(() => state.getPath('user'))
  const seen = vi.fn()
  const limited = vi.fn()
  const shallow = vi.fn()
  const deep = runtime.watch(read, seen, { deep: true, flush: 'sync' })
  const one = runtime.watch(() => state.getPath('user'), limited, { deep: 1 })
  const zero = runtime.watch(() => state.getPath('user'), shallow, { deep: 0 })
  onTestFinished(() => {
    deep.dispose()
    one.dispose()
    zero.dispose()
    state.dispose()
  })

  state.setPath('other', 1)
  expect(read).toHaveBeenCalledTimes(1)
  state.setPath('user.n', 2)
  expect(read).toHaveBeenCalledTimes(2)
  expect(seen).toHaveBeenCalledExactlyOnceWith(
    state.peek().user,
    { n: 1, nested: { n: 0 } },
    expect.any(Function),
  )
  state.setPath('user.nested.n', 1)
  expect(seen).toHaveBeenCalledTimes(2)
  expect(limited).toHaveBeenCalledOnce()
  expect(shallow).not.toHaveBeenCalled()
  deep.dispose()
  state.setPath('user.n', 3)
  expect(seen).toHaveBeenCalledTimes(2)
})

it('N07 tracks nested signals through cyclic paths and rebinds on root replacement', ({
  onTestFinished,
}) => {
  const first = signal(1)
  const second = signal(3)
  const user = { n: first, self: {} }
  user.self = user
  const state = signal({ user })
  const seen = vi.fn()
  const handle = runtime.watch(() => state.getPath(['user']), seen, { deep: true, flush: 'sync' })
  onTestFinished(() => {
    handle.dispose()
    state.dispose()
    first.dispose()
    second.dispose()
  })
  first.set(2)
  expect(seen).toHaveBeenCalledOnce()
  const [current, previous] = seen.mock.calls[0]!
  expect(current).toBe(user)
  expect(previous.n).toBe(1)
  expect(previous.self).toBe(previous)
  state.set({ user: { n: second, self: {} } })
  first.set(9)
  second.set(4)
  handle.dispose()
  second.set(5)
  expect(seen.mock.calls.map(([, old]) => old.n)).toEqual([1, 2, 3])
})

it('applies equals, post scheduling and once cleanup to a computed path projection', async ({
  onTestFinished,
}) => {
  const n = signal(0)
  const derived = runtime.computed(() => ({ user: { n: n.get() } }))
  const projection = { getPath: () => derived.getPath('user') }
  const cleanup = vi.fn()
  const seen = vi.fn(() => cleanup)
  const equals = vi.fn(() => false).mockReturnValueOnce(true)
  const handle = runtime.watch(() => projection.getPath(), seen, {
    deep: true,
    flush: 'post',
    once: true,
    equals,
  })
  onTestFinished(() => {
    handle.dispose()
    derived.dispose()
    n.dispose()
  })
  n.set(1)
  await runtime.nextTick()
  expect(equals).toHaveBeenCalledExactlyOnceWith({ n: 0 }, { n: 1 })
  expect(seen).not.toHaveBeenCalled()
  n.set(2)
  n.set(3)
  expect(seen).not.toHaveBeenCalled()
  await runtime.nextTick()
  expect(seen).toHaveBeenCalledExactlyOnceWith({ n: 3 }, { n: 1 }, expect.any(Function))
  n.set(4)
  await runtime.nextTick()
  expect(seen).toHaveBeenCalledOnce()
  expect(cleanup).not.toHaveBeenCalled()
  handle.dispose()
  expect(cleanup).toHaveBeenCalledOnce()
})
