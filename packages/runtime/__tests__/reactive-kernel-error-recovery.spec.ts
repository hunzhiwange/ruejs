// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'

import {
  batch,
  computed,
  effect,
  nextTick,
  setReactiveScheduling,
  signal,
  untrack,
} from '../src/reactivity/index'
import { createReactiveKernel } from '../src/runtime-core/reactive-kernel/index'

const flushMicrotasks = async (): Promise<void> => {
  await nextTick()
  await Promise.resolve()
  await Promise.resolve()
}

afterEach(() => {
  setReactiveScheduling('frame')
})

describe('reactive-kernel error recovery, self-write guard, and nextTick cancellation', () => {
  it('restores kernel tracking after nested untrack throws without a scalar bridge', ({
    onTestFinished,
  }) => {
    setReactiveScheduling('sync')
    const skipped = signal(0)
    const tracked = signal(0)
    const seen: number[] = []
    const bridge = globalThis as typeof globalThis & { __rue_su__?: unknown }
    const original = Object.getOwnPropertyDescriptor(bridge, '__rue_su__')
    delete bridge.__rue_su__
    onTestFinished(() => {
      if (original) Object.defineProperty(bridge, '__rue_su__', original)
      skipped.dispose()
      tracked.dispose()
    })
    const sub = effect(() => {
      expect(() =>
        untrack(() =>
          untrack(() => {
            skipped.get()
            throw new Error('inner')
          }),
        ),
      ).toThrow('inner')
      seen.push(tracked.get())
    })
    onTestFinished(() => sub.dispose())
    skipped.set(1)
    tracked.set(1)
    expect(seen).toEqual([0, 1])
  })

  it('isolates sync sibling effects when an earlier effect throws and rethrows the first error (BUG-RX-01)', () => {
    setReactiveScheduling('sync')
    const source = signal(0)
    const seen: number[] = []
    let thirdRuns = 0

    const first = effect(() => {
      if (source.get() === 1) throw new Error('first-boom')
    })
    const second = effect(() => {
      if (source.get() === 1) throw new Error('second-boom')
    })
    const third = effect(() => {
      thirdRuns += 1
      seen.push(source.get())
    })

    expect(seen).toEqual([0])
    expect(() => source.set(1)).toThrow('first-boom')
    expect(seen).toEqual([0, 1])

    source.set(2)
    source.set(3)

    first.dispose()
    second.dispose()
    third.dispose()
    expect(seen).toEqual([0, 1, 2, 3])
    expect(thirdRuns).toBe(4)
  })

  it('recovers when onTrigger or a custom scheduler throws without stranding pending flags (BUG-RX-02)', async () => {
    setReactiveScheduling('microtask')
    const source = signal(0)
    const seenA: number[] = []
    const seenB: number[] = []
    let explode = true

    const a = effect(
      () => {
        seenA.push(source.get())
      },
      {
        onTrigger: () => {
          if (explode) {
            explode = false
            throw new Error('debug hook failed')
          }
        },
      },
    )
    const b = effect(() => {
      seenB.push(source.get())
    })

    expect(() => source.set(1)).toThrow('debug hook failed')
    await flushMicrotasks()
    expect(seenA).toEqual([0, 1])
    expect(seenB).toEqual([0, 1])

    source.set(2)
    await flushMicrotasks()
    expect(seenA).toEqual([0, 1, 2])
    expect(seenB).toEqual([0, 1, 2])

    a.dispose()
    b.dispose()

    // Custom scheduler throwing must not leave the effect permanently pending
    const kernel = createReactiveKernel()
    kernel.setReactiveScheduling('sync')
    const s3 = kernel.createSignal(0)
    const seenS3: number[] = []
    let failOnTrigger = false
    const withCustom = kernel.createEffect(
      () => {
        seenS3.push(s3.get())
      },
      {
        scheduler: runner => {
          if (failOnTrigger) {
            failOnTrigger = false
            throw new Error('custom scheduler boom')
          }
          runner()
        },
      },
    )
    expect(seenS3).toEqual([0])
    failOnTrigger = true
    expect(() => s3.set(1)).toThrow('custom scheduler boom')
    s3.set(2)
    expect(seenS3).toEqual([0, 2])

    withCustom.dispose()
  })

  it('blocks self-rescheduling on initial run consistently with subsequent runs across modes (BUG-RX-03)', async () => {
    for (const mode of ['microtask', 'sync'] as const) {
      setReactiveScheduling(mode)
      const s = signal(0)
      let runs = 0
      const handle = effect(() => {
        runs += 1
        const current = s.get()
        if (runs > 20) return
        s.set(current + 1)
      })
      await flushMicrotasks()
      await flushMicrotasks()
      const firstRuns = runs

      runs = 0
      s.set(100)
      await flushMicrotasks()
      await flushMicrotasks()
      const triggeredRuns = runs

      handle.dispose()
      expect(firstRuns).toBe(1)
      expect(triggeredRuns).toBe(1)
    }

    // Writing upstream signal of a tracked computed during effect run must not strand the computed
    setReactiveScheduling('sync')
    const base = signal(0)
    const doubled = computed(() => base.get() * 2)
    const seen: number[] = []
    let selfWrites = 0
    const derivedEffect = effect(() => {
      seen.push(doubled.get())
      if (selfWrites === 0) {
        selfWrites += 1
        base.set(1)
      }
    })
    expect(seen).toEqual([0])
    expect(doubled.get()).toBe(2)

    base.set(5)
    expect(seen).toEqual([0, 10])
    derivedEffect.dispose()
  })

  it('recovers downstream effects and chained computeds after validate recomputation throws (BUG-RX-06)', async () => {
    setReactiveScheduling('sync')
    const source = signal(0)
    const mid = computed(() => {
      if (source.get() === 1) throw new Error('computed boom')
      return source.get() * 10
    })
    const top = computed(() => mid.get() + 1)

    const seenA: number[] = []
    const seenB: number[] = []
    const a = effect(() => {
      seenA.push(top.get())
    })
    const b = effect(() => {
      seenB.push(mid.get())
    })

    expect(seenA).toEqual([1])
    expect(seenB).toEqual([0])

    expect(() => source.set(1)).toThrow('computed boom')
    // Direct reads still rethrow while upstream stays invalid
    expect(() => top.get()).toThrow('computed boom')

    // Upstream recovers -> both chained computed and sibling effects resume updating
    source.set(2)
    expect(seenA).toEqual([1, 21])
    expect(seenB).toEqual([0, 20])

    a.dispose()
    b.dispose()
  })

  it('resolves nextTick when all pending jobs queued in a batch are cancelled (BUG-RX-08)', async () => {
    for (const mode of ['microtask', 'sync', 'frame'] as const) {
      setReactiveScheduling(mode)
      const s = signal(0)
      const handle = effect(() => {
        s.get()
      })

      let resolved = false
      let tickPromise!: Promise<void>
      batch(() => {
        batch(() => {
          s.set(1)
          tickPromise = nextTick().then(() => {
            resolved = true
          })
          handle.dispose()
        })
      })

      await Promise.race([
        tickPromise,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`nextTick hung in ${mode} mode`)), 80),
        ),
      ])
      expect(resolved).toBe(true)
    }

    // When another job remains pending in the batch, nextTick still waits for it to run
    setReactiveScheduling('microtask')
    const s = signal(0)
    const events: string[] = []
    const first = effect(() => {
      s.get()
      events.push('first')
    })
    const second = effect(() => {
      events.push(`second:${s.get()}`)
    })
    events.length = 0

    let tickDone!: Promise<void>
    batch(() => {
      s.set(1)
      tickDone = nextTick(() => {
        events.push('tick')
      })
      first.dispose()
    })

    await tickDone
    expect(events).toEqual(['second:1', 'tick'])
    second.dispose()
  })
})
