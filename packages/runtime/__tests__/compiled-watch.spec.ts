import { describe, expect, it, vi } from 'vitest'

import { nextTick, ref, shallowRef, triggerRef, watch } from '../src/runtime-core/reactive.browser'
import { setReactiveScheduling, signal } from '../src/reactive-core'

describe('compiled watch dependency isolation', () => {
  it('keeps comparator reads outside the tracked source', () => {
    const source = ref(0)
    const side = ref(0)
    const equals = vi.fn((previous: number, next: number) => {
      void side.value
      return previous === next
    })
    const handle = watch(source, vi.fn(), { equals, flush: 'sync' })
    try {
      source.value++
      side.value++
      expect(equals).toHaveBeenCalledExactlyOnceWith(0, 1)
    } finally {
      handle.dispose()
    }
  })

  it('coalesces explicit direct ref refreshes while respecting getter and custom equality', async () => {
    setReactiveScheduling('frame')
    const source = shallowRef({ count: 1 })
    const seen: number[] = []
    const multi = vi.fn()
    const getter = vi.fn()
    const filtered = vi.fn()
    const equals = vi.fn(() => true)
    const handles = [
      watch(source, value => {
        seen.push(value.count)
      }),
      watch([source] as const, multi),
      watch(() => source.value, getter),
      watch(source, filtered, { equals }),
    ]
    try {
      source.value.count = 2
      triggerRef(source)
      triggerRef(source)
      expect(seen).toEqual([])
      await nextTick()
      expect(seen).toEqual([2])
      expect(multi).toHaveBeenCalledOnce()
      expect(getter).not.toHaveBeenCalled()
      expect(equals).toHaveBeenCalledOnce()
      expect(filtered).not.toHaveBeenCalled()

      const original = source.value
      source.value = { count: 3 }
      source.value = original
      await nextTick()
      expect(seen).toEqual([2])
      expect(multi).toHaveBeenCalledOnce()

      triggerRef(source)
    } finally {
      handles.forEach(handle => handle.dispose())
    }
    await nextTick()
    expect(seen).toEqual([2])
    expect(multi).toHaveBeenCalledOnce()
  })

  it('retains multi-source history when callbacks overwrite the delivered array', () => {
    const x = ref(0)
    const y = ref(0)
    const history: (number | undefined)[] = []
    const handle = watch(
      [x, y] as const,
      (values, previous) => {
        history.push(previous[0])
        values[0] = 99
      },
      { immediate: true, flush: 'sync' },
    )
    try {
      x.value = 1
      y.value = 2
      expect(history).toEqual([undefined, 0, 1])
    } finally {
      handle.dispose()
    }
  })

  it.each([false, true])('tracks only its source with immediate=%s', immediate => {
    setReactiveScheduling('sync')
    const source = signal(0)
    const scheduled = signal(false)
    const callback = vi.fn(() => {
      if (!scheduled.get()) scheduled.set(true)
    })
    const watcher = watch(() => source.get(), callback, { immediate })

    try {
      expect(callback).toHaveBeenCalledTimes(immediate ? 1 : 0)
      source.set(1)
      expect(callback).toHaveBeenLastCalledWith(1, 0, expect.any(Function))
      const calls = callback.mock.calls.length

      scheduled.set(false)
      expect(callback).toHaveBeenCalledTimes(calls)
      expect(scheduled.get()).toBe(false)

      source.set(2)
      expect(callback).toHaveBeenCalledTimes(calls + 1)
      expect(callback).toHaveBeenLastCalledWith(2, 1, expect.any(Function))
    } finally {
      watcher.dispose()
      source.dispose()
      scheduled.dispose()
    }
  })
})

describe('compact reactive primitives', () => {
  it('batches computed/watch updates and stops descendants with their owner', async () => {
    const r = await import('../src/compiler-runtime/entries/reactive')
    r.setReactiveScheduling('microtask')
    const parent = r.createOwner()
    const events: number[] = []
    let reads = 0
    let source!: ReturnType<typeof r.signal<number>>
    r.runWithOwner(parent, () => {
      const child = r.createOwner()
      r.runWithOwner(child, () => {
        source = r.signal(1)
        const doubled = r.computed(() => {
          reads++
          return source.get() * 2
        })
        r.watch(
          () => doubled.value,
          next => {
            events.push(next)
          },
          { immediate: true },
        )
      })
    })
    expect([reads, events]).toEqual([1, [2]])
    r.batch(() => {
      source.set(2)
      source.set(3)
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(events).toEqual([2, 6])
    r.disposeOwner(parent)
    source.set(4)
    await Promise.resolve()
    expect(events).toEqual([2, 6])
    r.setReactiveScheduling('frame')
  })
})
