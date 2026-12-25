// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'

import { nextTick, setReactiveScheduling, signal } from '../src'
import { _$compiledRenderEffect } from '../src/runtime-core/compiled'
import { ReactiveRuntimeState } from '../src/runtime-core/reactive-kernel/runtime-state'
import { ReactiveScheduler } from '../src/runtime-core/reactive-kernel/scheduler'

const replaceWindowMethod = (
  name: 'requestAnimationFrame' | 'setTimeout',
  value: unknown,
): (() => void) => {
  const descriptor = Object.getOwnPropertyDescriptor(window, name)
  Object.defineProperty(window, name, { configurable: true, value, writable: true })
  return () => {
    if (descriptor === undefined) Reflect.deleteProperty(window, name)
    else Object.defineProperty(window, name, descriptor)
  }
}

const disposers: Array<() => void> = []

afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.()
  }
  vi.useRealTimers()
  vi.restoreAllMocks()
  setReactiveScheduling('frame')
})

describe('reactive-kernel scheduler drain', () => {
  it('does not run a queued render job twice when dirtied before its turn in the same drain', async () => {
    const a = signal(0)
    const b = signal(0)
    let e2Runs = 0
    const seen: number[] = []

    const e1 = _$compiledRenderEffect(() => {
      const next = a.get()
      if (next > 0) b.set(next * 10)
    })
    const e2 = _$compiledRenderEffect(() => {
      e2Runs += 1
      seen.push(a.get() + b.get())
    })
    disposers.push(
      () => e1.dispose(),
      () => e2.dispose(),
    )

    expect(e2Runs).toBe(1)
    expect(seen).toEqual([0])

    a.set(1)
    await nextTick()

    expect(e2Runs).toBe(2)
    expect(seen).toEqual([0, 11])
  })

  it('deduplicates an upcoming job in the same round while cascading an already-executed job to the next round', async () => {
    const state = new ReactiveRuntimeState()
    const scheduler = new ReactiveScheduler(state)
    const events: string[] = []
    state.schedulingMode = 'microtask'

    let e1Count = 0
    let duplicateInserted: boolean | undefined
    let cascadeInserted: boolean | undefined
    scheduler.schedule(1, () => {
      e1Count += 1
      events.push(`E1:${e1Count}`)
      if (e1Count === 1) {
        duplicateInserted = scheduler.schedule(2, () => events.push('E2:duplicate'))
      }
    })
    scheduler.schedule(2, () => {
      events.push('E2')
      if (e1Count === 1) {
        cascadeInserted = scheduler.schedule(1, () => events.push('E1:cascade'))
      }
    })

    await scheduler.nextTick()

    expect(duplicateInserted).toBe(false)
    expect(cascadeInserted).toBe(true)
    expect(events).toEqual(['E1:1', 'E2', 'E1:cascade'])
    expect(scheduler.pendingCount).toBe(0)
    expect(scheduler.isFlushPending).toBe(false)
  })

  it('cancels a queued job scheduled earlier in the same drain pass', async () => {
    const state = new ReactiveRuntimeState()
    const scheduler = new ReactiveScheduler(state)
    const events: string[] = []
    state.schedulingMode = 'microtask'

    let cancelled: boolean | undefined
    scheduler.schedule(1, () => {
      events.push('E1')
      cancelled = scheduler.cancel(2)
    })
    scheduler.schedule(2, () => {
      events.push('E2')
    })
    scheduler.schedule(3, () => {
      events.push('E3')
    })

    await scheduler.nextTick()

    expect(cancelled).toBe(true)
    expect(events).toEqual(['E1', 'E3'])
    expect(scheduler.pendingCount).toBe(0)
    expect(scheduler.isFlushPending).toBe(false)
  })

  it('preserves FIFO order without re-entrant preemption when draining sync batch', () => {
    const state = new ReactiveRuntimeState()
    const scheduler = new ReactiveScheduler(state)
    const events: string[] = []
    state.schedulingMode = 'sync'

    scheduler.batch(() => {
      scheduler.schedule(1, () => {
        events.push('E1:start')
        scheduler.schedule(3, () => {
          events.push('E3')
        })
        events.push('E1:end')
      })
      scheduler.schedule(2, () => {
        events.push('E2')
      })
    })

    expect(events).toEqual(['E1:start', 'E1:end', 'E2', 'E3'])
    expect(scheduler.pendingCount).toBe(0)
    expect(scheduler.isFlushPending).toBe(false)
  })

  it('does not steal a subsequent frame job when nextTick is called during flushing', async () => {
    vi.useFakeTimers()
    const rafCallbacks: FrameRequestCallback[] = []
    const raf = vi.fn((callback: FrameRequestCallback) => {
      rafCallbacks.push(callback)
      return rafCallbacks.length
    })
    const restoreRaf = replaceWindowMethod('requestAnimationFrame', raf)
    try {
      const state = new ReactiveRuntimeState()
      const scheduler = new ReactiveScheduler(state)
      const events: string[] = []
      let tickDuringFlush: Promise<void> | undefined

      scheduler.schedule(1, () => {
        events.push('frame1')
        tickDuringFlush = scheduler.nextTick()
      })

      expect(raf).toHaveBeenCalledTimes(1)
      rafCallbacks[0]?.(0)
      expect(events).toEqual(['frame1'])

      scheduler.schedule(2, () => {
        events.push('frame2')
      })
      expect(raf).toHaveBeenCalledTimes(2)

      await tickDuringFlush
      await Promise.resolve()
      expect(events).toEqual(['frame1'])

      rafCallbacks[1]?.(16)
      expect(events).toEqual(['frame1', 'frame2'])
      expect(scheduler.isFlushPending).toBe(false)
    } finally {
      restoreRaf()
    }
  })

  it('does not steal a frame queue in a microtask when nextTick is called inside batch', async () => {
    vi.useFakeTimers()
    const rafCallbacks: FrameRequestCallback[] = []
    const raf = vi.fn((callback: FrameRequestCallback) => {
      rafCallbacks.push(callback)
      return rafCallbacks.length
    })
    const restoreRaf = replaceWindowMethod('requestAnimationFrame', raf)
    try {
      const state = new ReactiveRuntimeState()
      const scheduler = new ReactiveScheduler(state)
      const events: string[] = []
      let tickInBatch: Promise<void> | undefined

      scheduler.batch(() => {
        scheduler.schedule(1, () => {
          events.push('batched-frame')
        })
        tickInBatch = scheduler.nextTick()
      })

      expect(raf).toHaveBeenCalledTimes(1)
      await Promise.resolve()
      await Promise.resolve()
      expect(events).toEqual([])

      rafCallbacks[0]?.(16)
      await tickInBatch
      expect(events).toEqual(['batched-frame'])
      expect(scheduler.isFlushPending).toBe(false)
    } finally {
      restoreRaf()
    }
  })
})
