import { afterEach, describe, expect, it } from 'vitest'

import {
  __rueGetCompiledReactiveDebugState,
  batch,
  computed,
  createOwner,
  disposeOwner,
  effect,
  isRef,
  nextTick,
  ref,
  runWithOwner,
  setReactiveScheduling,
  signal,
  toValue,
  unref,
} from '../src/reactivity/index'

afterEach(() => {
  setReactiveScheduling('frame')
})

describe('public compact computed synchronous lazy evaluation & writable support', () => {
  it('evaluates lazily and returns up-to-date value synchronously under default frame scheduling', () => {
    setReactiveScheduling('frame')
    const count = signal(1)
    let runs = 0
    const doubled = computed(() => {
      runs += 1
      return count.get() * 2
    })

    // Lazy: getter must not run before first read
    expect(runs).toBe(0)

    // First read evaluates once and caches across .value / .get() / .peek()
    expect(doubled.value).toBe(2)
    expect(doubled.get()).toBe(2)
    expect(doubled.peek()).toBe(2)
    expect(runs).toBe(1)

    // Under default frame scheduling, updating source stays lazy until read
    count.set(5)
    expect(runs).toBe(1)

    // Immediate synchronous read must return latest derived value without waiting for rAF
    expect(doubled.value).toBe(10)
    expect(doubled.get()).toBe(10)
    expect(runs).toBe(2)

    // Also verify microtask and sync modes return fresh values synchronously
    for (const mode of ['microtask', 'sync'] as const) {
      setReactiveScheduling(mode)
      const next = mode === 'microtask' ? 7 : 9
      count.set(next)
      expect(doubled.value).toBe(next * 2)
      expect(doubled.get()).toBe(next * 2)
    }

    // Unchanged derived value skips downstream computed recomputation
    let downstreamRuns = 0
    const parity = computed(() => count.get() % 2)
    const label = computed(() => {
      downstreamRuns += 1
      return parity.value === 0 ? 'even' : 'odd'
    })
    expect(label.value).toBe('odd')
    expect(downstreamRuns).toBe(1)
    count.set(11) // still odd
    expect(label.value).toBe('odd')
    expect(downstreamRuns).toBe(1)
    count.set(12) // now even
    expect(label.value).toBe('even')
    expect(downstreamRuns).toBe(2)

    label.dispose()
    parity.dispose()
    doubled.dispose()
    count.dispose()
  })

  it('prevents diamond dependency glitches and duplicate downstream effect runs', async () => {
    setReactiveScheduling('sync')
    const a = ref(1)
    let bRuns = 0
    let cRuns = 0
    let dRuns = 0

    const b = computed(() => {
      bRuns += 1
      return a.value + 1
    })
    const c = computed(() => {
      cRuns += 1
      return a.value * 10
    })
    const d = computed(() => {
      dRuns += 1
      return b.value + c.value
    })

    const snapshots: Array<[number, number, number]> = []
    let effectRuns = 0
    const stop = effect(() => {
      effectRuns += 1
      snapshots.push([b.value, c.value, d.value])
    })

    expect(snapshots).toEqual([[2, 10, 12]])
    expect({ bRuns, cRuns, dRuns, effectRuns }).toEqual({
      bRuns: 1,
      cRuns: 1,
      dRuns: 1,
      effectRuns: 1,
    })

    // Sync update must not produce torn intermediate states or duplicate effect runs
    a.value = 2
    expect(snapshots).toEqual([
      [2, 10, 12],
      [3, 20, 23],
    ])
    expect({ bRuns, cRuns, dRuns, effectRuns }).toEqual({
      bRuns: 2,
      cRuns: 2,
      dRuns: 2,
      effectRuns: 2,
    })

    // Microtask mode with batching also coalesces cleanly without glitches
    setReactiveScheduling('microtask')
    batch(() => {
      a.value = 3
      a.value = 4
    })
    expect(d.value).toBe(45)
    await nextTick()
    expect(snapshots).toEqual([
      [2, 10, 12],
      [3, 20, 23],
      [5, 40, 45],
    ])
    expect(effectRuns).toBe(3)

    // Unchanged derived value must not re-run downstream effect
    setReactiveScheduling('sync')
    const raw = ref(2)
    const bucket = computed(() => Math.floor(raw.value / 2))
    let bucketEffectRuns = 0
    const seenBuckets: number[] = []
    const stopBucket = effect(() => {
      bucketEffectRuns += 1
      seenBuckets.push(bucket.value)
    })
    expect(seenBuckets).toEqual([1])
    raw.value = 3 // Math.floor(3 / 2) === 1
    expect(seenBuckets).toEqual([1])
    expect(bucketEffectRuns).toBe(1)
    raw.value = 4 // Math.floor(4 / 2) === 2
    expect(seenBuckets).toEqual([1, 2])
    expect(bucketEffectRuns).toBe(2)

    stopBucket.dispose()
    bucket.dispose()
    raw.dispose()
    stop.dispose()
    d.dispose()
    c.dispose()
    b.dispose()
    a.dispose()
  })

  it('supports writable computed({ get, set }) and protects readonly computed', () => {
    setReactiveScheduling('sync')
    const first = ref('Ada')
    const last = ref('Lovelace')
    let getterRuns = 0

    const fullName = computed({
      get: () => {
        getterRuns += 1
        return `${first.value} ${last.value}`
      },
      set: (next: string) => {
        const [nextFirst = '', nextLast = ''] = next.split(' ')
        batch(() => {
          first.value = nextFirst
          last.value = nextLast
        })
      },
    })

    expect(getterRuns).toBe(0)
    expect(isRef(fullName)).toBe(true)
    expect(fullName.value).toBe('Ada Lovelace')
    expect(unref(fullName)).toBe('Ada Lovelace')
    expect(toValue(fullName)).toBe('Ada Lovelace')
    expect(getterRuns).toBe(1)

    fullName.value = 'Grace Hopper'
    expect(first.value).toBe('Grace')
    expect(last.value).toBe('Hopper')
    expect(fullName.value).toBe('Grace Hopper')
    expect(fullName.get()).toBe('Grace Hopper')
    expect(getterRuns).toBe(2)

    fullName.set('Alan Turing')
    expect(fullName.value).toBe('Alan Turing')
    expect(getterRuns).toBe(3)

    // Readonly computed via function or { get } rejects writes without corrupting cache
    const count = ref(3)
    const doubled = computed(() => count.value * 2)
    const tripled = computed({ get: () => count.value * 3 })

    expect(isRef(doubled)).toBe(true)
    expect(isRef(tripled)).toBe(true)
    expect(unref(doubled)).toBe(6)
    expect(toValue(doubled)).toBe(6)
    expect(Number(doubled)).toBe(6)
    expect(`${computed(() => 'rue')}`).toBe('rue')

    const seen: number[] = []
    const stop = effect(() => {
      seen.push(doubled.value)
    })
    expect(seen).toEqual([6])

    expect(() => {
      ;(doubled as any).value = 999
    }).toThrow(TypeError)
    expect(() => {
      ;(doubled as any).set(999)
    }).toThrow(TypeError)
    expect(() => {
      ;(doubled as any).update((v: number) => v + 1)
    }).toThrow(TypeError)
    expect(Reflect.set(doubled, 'value', 999)).toBe(false)
    expect(() => {
      ;(tripled as any).value = 888
    }).toThrow(TypeError)
    expect(() => {
      ;(tripled as any).set(888)
    }).toThrow(TypeError)

    expect(doubled.value).toBe(6)
    expect(tripled.value).toBe(9)
    expect(seen).toEqual([6])

    stop.dispose()
    tripled.dispose()
    doubled.dispose()
    count.dispose()
    fullName.dispose()
    first.dispose()
    last.dispose()
  })

  it('rethrows getter errors without caching undefined and recovers after dependency fixes', () => {
    setReactiveScheduling('sync')
    const input = ref(-1)
    let runs = 0
    const derived = computed(() => {
      runs += 1
      const current = input.value
      if (current < 0) throw new Error('negative input')
      return current * 3
    })

    expect(() => derived.value).toThrow('negative input')
    expect(runs).toBe(1)
    expect(() => derived.value).toThrow('negative input')
    expect(runs).toBe(2)

    const log: string[] = []
    const stop = effect(() => {
      try {
        log.push(`ok:${derived.value}`)
      } catch (error) {
        log.push(`err:${(error as Error).message}`)
      }
    })
    expect(log).toEqual(['err:negative input'])

    input.value = 4
    expect(derived.value).toBe(12)
    expect(log).toEqual(['err:negative input', 'ok:12'])

    stop.dispose()
    derived.dispose()
    input.dispose()
  })

  it('cleans up computed nodes and subscriptions when its CompiledOwner disposes', () => {
    setReactiveScheduling('sync')
    const baseline = __rueGetCompiledReactiveDebugState()
    const source = signal(1)
    const owner = createOwner()
    let runs = 0
    const seen: number[] = []
    let derived!: ReturnType<typeof computed<number>>

    runWithOwner(owner, () => {
      derived = computed(() => {
        runs += 1
        return source.get() * 10
      })
      effect(() => {
        seen.push(derived.value)
      })
    })

    expect(seen).toEqual([10])
    expect(runs).toBe(1)

    source.set(2)
    expect(seen).toEqual([10, 20])
    expect(runs).toBe(2)

    disposeOwner(owner)
    // Idempotent manual dispose after owner disposal
    expect(() => derived.dispose()).not.toThrow()

    source.set(3)
    expect(seen).toEqual([10, 20])
    expect(runs).toBe(2)

    source.dispose()
    expect(__rueGetCompiledReactiveDebugState()).toMatchObject({
      nodeCount: baseline.nodeCount,
      linkCount: baseline.linkCount,
      activeOwners: baseline.activeOwners,
      activeEffects: baseline.activeEffects,
    })
  })
})
