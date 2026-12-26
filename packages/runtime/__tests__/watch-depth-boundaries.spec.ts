import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, setReactiveScheduling, watch, watchFn } from '../../rue/src'
import { customRef } from '../src/runtime-core/reactive.browser'

beforeEach(() => setReactiveScheduling('sync'))
afterEach(() => setReactiveScheduling('frame'))

const entries: Array<[string, typeof watchFn]> = [
  ['watch', watch],
  ['watchFn', watchFn],
]

describe.each(entries)('%s deep snapshots', (_, observe) => {
  it('tracks nested refs and preserves enumerable symbol values', ({ onTestFinished }) => {
    const key = Symbol('count')
    const count = ref(1)
    const read = () => ({ [key]: count })
    const called = vi.fn()
    const handle = observe(read, called, { deep: true })
    onTestFinished(() => {
      handle.dispose()
      count.dispose()
    })
    count.value = 2
    expect(called).toHaveBeenCalledOnce()
    const [next, old] = called.mock.calls[0]!
    expect([old[key], next[key].value]).toEqual([1, 2])
  })

  it('compares child identity at depth one without evaluating child accessors', ({
    onTestFinished,
  }) => {
    const read = vi.fn(() => 'label')
    const makeChild = () => ({
      get label() {
        return read()
      },
      get get() {
        return read()
      },
    })
    const source = ref({ child: makeChild() })
    const called = vi.fn()
    const handle = observe(() => source.value, called, { deep: 1 })
    onTestFinished(() => {
      handle.dispose()
      source.dispose()
    })
    expect(read).not.toHaveBeenCalled()
    source.value = { child: source.value.child }
    expect(called).not.toHaveBeenCalled()
    source.value = { child: makeChild() }
    expect(called).toHaveBeenCalledOnce()
    expect(read).not.toHaveBeenCalled()
  })

  it('reads a self-referential customRef only once per snapshot', ({ onTestFinished }) => {
    let reads = 0
    const loop = customRef<unknown>(track => ({
      get(): unknown {
        track()
        return ++reads >= 64 ? null : loop
      },
      set() {},
    }))
    const handle = observe(
      () => ({ loop }),
      () => {},
      { deep: true },
    )
    onTestFinished(() => {
      handle.dispose()
      loop.dispose()
    })
    expect(reads).toBe(1)
  })

  it('terminates a mutually recursive signal chain at finite depth', ({ onTestFinished }) => {
    const left = { get: vi.fn((): unknown => right) }
    const right = { get: vi.fn((): unknown => left) }
    const handle = observe(
      () => ({ left }),
      () => {},
      { deep: 100 },
    )
    onTestFinished(() => handle.dispose())
    expect(left.get).toHaveBeenCalledTimes(1)
    expect(right.get).toHaveBeenCalledTimes(1)
  })

  it('retains aliases through a cyclic Map and Set and caches undefined reads', ({
    onTestFinished,
  }) => {
    const value = ref(1)
    const get = vi.fn(() => undefined)
    const missing = { get }
    const shared = { value, missing }
    const map = new Map<object, Set<object>>()
    map.set(shared, new Set([shared, map]))
    const called = vi.fn()
    const handle = observe(() => ({ map, shared, missing }), called, { deep: true })
    onTestFinished(() => {
      handle.dispose()
      value.dispose()
    })
    expect(get).toHaveBeenCalledTimes(1)
    value.value++
    expect(get).toHaveBeenCalledTimes(2)
    const old = called.mock.calls[0]![1]
    expect(old.shared.value).toBe(1)
    expect(old.map.get(old.shared).has(old.map)).toBe(true)
    expect(old.map.get(old.shared).has(old.shared)).toBe(true)
  })
})
