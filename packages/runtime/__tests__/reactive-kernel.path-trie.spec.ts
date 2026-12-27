import { describe, expect, it } from 'vitest'
import { createComputed } from '../src/runtime-core/reactive-kernel/computed'
import { batch, ReactiveEffectRuntime } from '../src/runtime-core/reactive-kernel/effect'
import { createSignal } from '../src/runtime-core/reactive-kernel/signal'

const setup = () => {
  const runtime = new ReactiveEffectRuntime()
  runtime.setScheduling('sync')
  return runtime
}
describe('Signal path Trie', () => {
  it('separates delimiter strings, symbols and noncanonical numeric keys', () => {
    const runtime = setup(),
      a = Symbol('a'),
      b = Symbol('a')
    const signal = createSignal(runtime, {
      'a/s:b': 1,
      a: { b: 2 },
      [a]: 3,
      [b]: 4,
      '01': 5,
      '1': 6,
    })
    const paths = [['a/s:b'], ['a', 'b'], [a], [b], ['01'], [1]] as const
    const hits = paths.map(() => 0)
    paths.forEach((path, i) =>
      runtime.createEffect(() => {
        signal.getPath(path)
        hits[i]++
      }),
    )
    signal.setPath(['a/s:b'], 7)
    signal.setPath([a], 8)
    signal.setPath(['01'], 9)
    expect(hits).toEqual([2, 1, 2, 1, 2, 1])
    expect(signal.peekPath(['1'])).toBe(6)
  })
  it('peeks at dynamic paths without retaining trie nodes', () => {
    const runtime = setup()
    const rows = Array.from({ length: 512 }, (_, i) => i)
    const signal = createSignal(runtime, { rows })
    for (const [i, value] of rows.entries()) {
      expect(signal.peekPath(`rows.${i}`)).toBe(value)
      expect(signal.peekPath(['rows', i])).toBe(value)
      expect(signal.peekPath(['missing', i])).toBeUndefined()
    }
    expect(signal.pathNodeCount).toBe(0)
    expect(signal.peekPath('')).toBe(signal.peek())

    const token = signal.resolvePath('rows.0')
    const count = signal.pathNodeCount
    expect(signal.peekPath(token)).toBe(0)
    expect(signal.peekPath('rows.0')).toBe(0)
    expect(signal.peekPath('rows..1')).toBe(1)
    expect(signal.pathNodeCount).toBe(count)
    const other = createSignal(runtime, { rows })
    expect(() => other.peekPath(token)).toThrow('Path token belongs to another signal')
  })
  it('updates a 10000-item array in place and reuses static tokens', () => {
    const runtime = setup(),
      items = Array.from({ length: 10000 }, (_, count) => ({ count }))
    const root = { items },
      signal = createSignal(runtime, root)
    const token = signal.resolvePath(['items', 9999, 'count'])
    expect(signal.resolvePath('items.9999.count')).toBe(token)
    expect(signal.resolvePath(['items', '9999', 'count'])).toBe(token)
    for (let i = 0; i < 100; i++) signal.updatePath(token, value => Number(value) + 1)
    expect(signal.peek()).toBe(root)
    expect(signal.peek().items).toBe(items)
    expect(signal.getPath(token)).toBe(10099)
  })
  it('notifies exact, descendant and ancestor watchers precisely', () => {
    const runtime = setup(),
      signal = createSignal(runtime, { a: { b: 1 }, other: 1 })
    const hits = [0, 0, 0, 0]
    runtime.createEffect(() => {
      signal.getPath('a')
      hits[0]++
    })
    runtime.createEffect(() => {
      signal.trackPath('a', true)
      hits[1]++
    })
    runtime.createEffect(() => {
      signal.getPath('a.b')
      hits[2]++
    })
    runtime.createEffect(() => {
      signal.getPath('other')
      hits[3]++
    })
    signal.setPath('a.b', 2)
    expect(hits).toEqual([1, 2, 2, 1])
    signal.setPath('a', { b: 3 })
    expect(hits).toEqual([2, 3, 3, 1])
  })
  it('releases registered graph nodes and permits token reuse after watcher disposal', () => {
    const runtime = setup(),
      signal = createSignal(runtime, { a: { b: 1 } })
    const token = signal.resolvePath('a.b')
    const effect = runtime.createEffect(() => signal.getPath(token))
    expect(runtime.graph.debugStats().nodeCount).toBe(3)
    expect(signal.pathNodeCount).toBe(2)
    effect.dispose()
    signal.triggerPath(token)
    expect(runtime.graph.debugStats().nodeCount).toBe(1)
    let hits = 0
    const nextEffect = runtime.createEffect(() => {
      signal.getPath(token)
      hits++
    })
    signal.setPath(token, 2)
    expect(hits).toBe(2)
    signal.dispose()
    expect(signal.pathNodeCount).toBe(0)
    nextEffect.dispose()
    expect(runtime.graph.debugStats().nodeCount).toBe(0)
  })
})

describe.each(['default', 'Object.is', 'custom'])('path structure with %s equality', mode => {
  const custom = mode === 'custom'
  const setupSignal = <T>(value: T) => {
    const runtime = setup()
    const equals = custom ? (a: T, b: T) => Object.is(a, b) : Object.is
    const signal = createSignal(runtime, value, mode === 'default' ? undefined : { equals })
    return { runtime, signal }
  }

  it('invalidates deleted indices and their children once while keeping siblings cached', () => {
    const { runtime, signal } = setupSignal({ items: [{ n: 1 }, { n: 2 }, { n: 3 }] })
    let retainedRuns = 0
    const retained = createComputed(runtime, () => {
      retainedRuns++
      return signal.getPath('items.0')
    })
    const item = createComputed(runtime, () => signal.getPath('items.2'))
    const value = createComputed(runtime, () => signal.getPath('items.2.n'))
    let runs = 0
    runtime.createEffect(() => {
      signal.getPath('items.length')
      signal.getPath('items.2.n')
      runs++
    })
    const first = retained.get()
    expect(item.get()).toEqual({ n: 3 })
    expect(value.get()).toBe(3)
    batch(runtime, () => {
      signal.setPath('items.length', 1)
      signal.setPath('items.length', 8)
    })
    expect([item.get(), value.get()]).toEqual([undefined, undefined])
    expect(retained.get()).toBe(first)
    expect([retainedRuns, runs]).toEqual([1, 2])
  })

  it('tracks newly created ancestors and distinguishes missing keys from own undefined', () => {
    const { runtime, signal } = setupSignal({ items: Array(2) })
    const exists = createComputed(runtime, () => signal.getPath('profile') !== undefined)
    expect(exists.get()).toBe(false)
    let siblingRuns = 0
    runtime.createEffect(() => {
      signal.getPath('profile.other')
      siblingRuns++
    })
    signal.setPath('profile.contact.name', undefined)
    expect(exists.get()).toBe(true)
    expect(Object.hasOwn(signal.peekPath('profile.contact') as object, 'name')).toBe(true)
    expect(siblingRuns).toBe(1)
    let runs = 0
    runtime.createEffect(() => {
      signal.getPath('items.0')
      runs++
    })
    signal.setPath('items.0', undefined)
    expect(Object.hasOwn(signal.peek().items, 0)).toBe(true)
    signal.setPath('items.0', undefined)
    expect(runs).toBe(2)
  })

  it('keeps caches aligned with a truncation stopped by a non-configurable index', () => {
    const items = [0, 1, 2, 3]
    Object.defineProperty(items, '1', { configurable: false })
    const { runtime, signal } = setupSignal({ items })
    const last = createComputed(runtime, () => signal.getPath('items.3'))
    const length = createComputed(runtime, () => signal.getPath('items.length'))
    expect([last.get(), length.get()]).toEqual([3, 4])
    expect(() => signal.setPath('items.length', 0)).toThrow(TypeError)
    expect([last.get(), length.get()]).toEqual(custom ? [3, 4] : [undefined, 2])
    expect(length.get()).toBe(signal.peek().items.length)
  })

  it('preserves the cached identity of an ancestor across in-place writes and updates it on copy', () => {
    const { runtime, signal } = setupSignal({ profile: { name: 'Ada' } })
    const profile = createComputed(runtime, () => signal.getPath('profile'))
    const initial = profile.get()
    signal.setPath('profile.name', 'Lin')
    expect(profile.get()).toBe(signal.peek().profile)
    expect(profile.get() === initial).toBe(!custom)
  })

  it('preserves the original updater error and leaves failed writes unpublished', () => {
    const { runtime, signal } = setupSignal({ n: 4, items: [] })
    let runs = 0
    runtime.createEffect(() => {
      signal.get()
      runs++
    })
    const failure = new Error('stop')
    let caught: unknown
    try {
      signal.updatePath('n', () => {
        throw failure
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBe(failure)
    expect(() => signal.setPath('items.length', -1)).toThrow(RangeError)
    expect(signal.peek()).toEqual({ n: 4, items: [] })
    expect(runs).toBe(1)
  })
})
