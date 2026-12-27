import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, setReactiveScheduling, watch } from '../../rue/src'

beforeEach(() => setReactiveScheduling('sync'))
afterEach(() => setReactiveScheduling('frame'))

describe('round 7 collection snapshots W01–W08', () => {
  it.each([
    ['direct', true, 1],
    ['getter', true, 1],
    ['getter', 1, 1],
    ['direct', 1, 2],
  ] as const)('tracks both Map keys (%s, deep %s, second %s)', (mode, deep, initial) => {
    const a = ref(1)
    const b = ref<number>(initial)
    const map = new Map([
      [a, 'a'],
      [b, 'b'],
    ])
    const called = vi.fn()
    const handle = watch(mode === 'direct' ? map : () => map, called, { deep })
    try {
      a.value = 3
      expect(called).toHaveBeenCalledOnce()
      b.value = 4
      expect(called).toHaveBeenCalledTimes(2)
      expect([...map.keys()]).toEqual([a, b])
      expect([a.value, b.value]).toEqual([3, 4])
      for (const [index, [next, old]] of called.mock.calls.entries()) {
        expect(next).toBe(map)
        expect(old.size).toBe(2)
        expect([...old.values()]).toEqual(['a', 'b'])
        expect([...old.keys()].map(key => key.value)).toEqual([index ? 3 : 1, initial])
      }
      handle.dispose()
      a.value++
      b.value++
      expect(called).toHaveBeenCalledTimes(2)
    } finally {
      handle.dispose()
      a.dispose()
      b.dispose()
    }
  })

  it('detects changes to either value under equal-valued Map keys', () => {
    const a = ref(1)
    const b = ref(1)
    const first = ref('a')
    const last = ref('b')
    const called = vi.fn()
    const handle = watch(
      new Map([
        [a, first],
        [b, last],
      ]),
      called,
    )
    try {
      first.value = 'A'
      expect(called).toHaveBeenCalledOnce()
      last.value = 'B'
      expect(called).toHaveBeenCalledTimes(2)
      expect(called.mock.calls.map(([, old]) => [...old.values()])).toEqual([
        ['a', 'b'],
        ['A', 'b'],
      ])
    } finally {
      handle.dispose()
      for (const item of [a, b, first, last]) item.dispose()
    }
  })

  it.each([1, true])('keeps all three Set samples at depth %s', deep => {
    const a = ref(1)
    const b = ref(1)
    const c = ref(2)
    const set = new Set([a, b, c, a])
    const called = vi.fn()
    const handle = watch(set, called, { deep })
    try {
      a.value = 2
      expect([...set].map(item => item.value)).toEqual([2, 1, 2])
      expect(called).toHaveBeenCalledOnce()
      const old = called.mock.calls[0]![1]
      expect(old.size).toBe(3)
      expect([...old].map(item => item.value)).toEqual([1, 1, 2])
    } finally {
      handle.dispose()
      a.dispose()
      b.dispose()
      c.dispose()
    }
  })

  it('compares samples by handle across reevaluation, replacement', () => {
    const a = ref(1)
    const b = ref(1)
    const tick = ref(0)
    const called = vi.fn()
    const handle = watch(() => new Set(tick.value < 2 ? [a] : [b]), called, { deep: true })
    try {
      tick.value++
      expect(called).not.toHaveBeenCalled()
      tick.value++
      expect(called).toHaveBeenCalledOnce()
      a.value++
      expect(called).toHaveBeenCalledOnce()
      b.value++
      expect(called).toHaveBeenCalledTimes(2)
    } finally {
      handle.dispose()
      a.dispose()
      b.dispose()
      tick.dispose()
    }
  })

  it('preserves shared keys, cycles, and array samples', () => {
    const a = ref(1)
    const b = ref(1)
    const key = { a }
    const map = new Map<object, unknown>()
    map.set(key, new Set([key, map, a]))
    map.set(a, [a, b])
    const called = vi.fn()
    const handle = watch({ key, map }, called)
    try {
      a.value++
      expect(called).toHaveBeenCalledOnce()
      const old = called.mock.calls[0]![1]
      const members = old.map.get(old.key)
      expect(members.has(old.key)).toBe(true)
      expect(members.has(old.map)).toBe(true)
      expect(old.map.get([...members][2])).toEqual([1, 1])
      expect(old.key.a).toBe(1)
    } finally {
      handle.dispose()
      a.dispose()
      b.dispose()
    }
  })

  it('keeps objects beyond the depth boundary by reference', () => {
    const nested = ref(1)
    const key = { nested }
    const a = ref(1)
    const called = vi.fn()
    const handle = watch(new Map([[key, a]]), called, { deep: 1 })
    try {
      nested.value++
      expect(called).not.toHaveBeenCalled()
      a.value++
      expect(called).toHaveBeenCalledOnce()
      expect(called.mock.calls[0]![1].get(key)).toBe(1)
    } finally {
      handle.dispose()
      nested.dispose()
      a.dispose()
    }
  })
})
