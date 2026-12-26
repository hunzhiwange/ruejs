// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  _$compiledStateSignal,
  createOwner,
  disposeOwner,
  effect,
  registerOwnerLifecycle,
  runWithOwner,
  setReactiveScheduling,
} from '../src/reactivity/index'
import { getOwnerValue, setOwnerValue } from '../src/reactive-core'
import { createReactiveKernel } from '../src/runtime-core/reactive-kernel/index'

afterEach(() => {
  vi.useRealTimers()
  setReactiveScheduling('frame')
})

describe('BUG-RX-10: reactive-kernel watch debounce reset and cleanup', () => {
  it('resets debounce timer on every staggered write for watchSignal', () => {
    vi.useFakeTimers()
    const kernel = createReactiveKernel()
    kernel.setReactiveScheduling('sync')
    const source = kernel.createSignal(0)
    const events: Array<[number, number | undefined]> = []
    const handle = kernel.watchSignal(
      source,
      (next, previous) => {
        events.push([next, previous])
      },
      { debounce: 20 },
    )

    source.set(1)
    vi.advanceTimersByTime(10)
    source.set(2)
    vi.advanceTimersByTime(10)
    expect(events).toEqual([])

    source.set(3)
    vi.advanceTimersByTime(19)
    expect(events).toEqual([])

    vi.advanceTimersByTime(1)
    expect(events).toEqual([[3, 0]])

    // Subsequent burst resets the timer again.
    source.set(4)
    vi.advanceTimersByTime(15)
    source.set(5)
    vi.advanceTimersByTime(15)
    expect(events).toEqual([[3, 0]])
    vi.advanceTimersByTime(5)
    expect(events).toEqual([
      [3, 0],
      [5, 3],
    ])

    handle.dispose()
  })

  it('resets debounce timer on staggered writes for watchEffect and clears timer on dispose', () => {
    vi.useFakeTimers()
    const kernel = createReactiveKernel()
    kernel.setReactiveScheduling('sync')
    const source = kernel.createSignal(0)
    const seen: number[] = []
    const handle = kernel.watchEffect(
      () => {
        seen.push(source.get())
      },
      { debounce: 25 },
    )
    expect(seen).toEqual([0])

    source.set(1)
    vi.advanceTimersByTime(15)
    source.set(2)
    vi.advanceTimersByTime(15)
    expect(seen).toEqual([0])
    vi.advanceTimersByTime(10)
    expect(seen).toEqual([0, 2])

    // Disposing cancels any pending debounce timer.
    source.set(3)
    expect(vi.getTimerCount()).toBe(1)
    handle.dispose()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(50)
    expect(seen).toEqual([0, 2])
  })

  it('resets debounce timer for computed sources and keeps immediate initial run synchronous', () => {
    vi.useFakeTimers()
    const kernel = createReactiveKernel()
    kernel.setReactiveScheduling('sync')
    const source = kernel.createSignal(1)
    let computedRuns = 0
    const doubled = kernel.createComputed(() => {
      computedRuns += 1
      return source.get() * 2
    })
    const events: Array<[number, number | undefined]> = []
    const handle = kernel.watchSignal(
      doubled,
      (next, previous) => {
        events.push([next, previous])
      },
      { debounce: 20, immediate: true },
    )
    expect(events).toEqual([[2, undefined]])
    expect(computedRuns).toBe(1)

    source.set(2)
    vi.advanceTimersByTime(10)
    source.set(3)
    vi.advanceTimersByTime(10)
    expect(events).toEqual([[2, undefined]])
    expect(computedRuns).toBe(1)

    vi.advanceTimersByTime(10)
    expect(events).toEqual([
      [2, undefined],
      [6, 2],
    ])
    expect(computedRuns).toBe(2)

    handle.dispose()
    doubled.dispose()
  })
})

describe('BUG-RX-11: setPath array extension notifies length subscribers', () => {
  it('notifies length path when extending nested or root arrays via setPath without duplicate root runs', () => {
    setReactiveScheduling('sync')
    const state = _$compiledStateSignal({ items: ['a', 'b'] as (string | undefined)[] })
    const lengths: unknown[] = []
    const item2Values: unknown[] = []
    let descendantRuns = 0

    const lengthEffect = effect(() => {
      lengths.push(state.getPath('items.length'))
    })
    const itemEffect = effect(() => {
      item2Values.push(state.getPath(['items', 2]))
    })
    const descendantEffect = effect(() => {
      state.trackPath('items', true)
      descendantRuns += 1
    })

    // In-bounds write does not trigger length subscribers.
    state.setPath(['items', 0], 'a2')
    expect(lengths).toEqual([2])
    expect(descendantRuns).toBe(2)

    // Extending by index notifies both index and length once, and descendant once.
    state.setPath(['items', 2], 'c')
    expect(lengths).toEqual([2, 3])
    expect(item2Values).toEqual([undefined, 'c'])
    expect(descendantRuns).toBe(3)

    // Sparse extension also updates length.
    state.setPath('items.5', 'f')
    expect(lengths).toEqual([2, 3, 6])
    expect(descendantRuns).toBe(4)

    // Extending with explicit undefined still updates length.
    state.setPath(['items', 6], undefined)
    expect(lengths).toEqual([2, 3, 6, 7])

    lengthEffect.dispose()
    itemEffect.dispose()
    descendantEffect.dispose()
    state.dispose()

    // Root array signal.
    const rootArray = _$compiledStateSignal(['x', 'y'])
    const rootLengths: unknown[] = []
    const rootLenEffect = effect(() => {
      rootLengths.push(rootArray.getPath('length'))
    })
    rootArray.setPath([2], 'z')
    expect(rootLengths).toEqual([2, 3])
    rootLenEffect.dispose()
    rootArray.dispose()
  })

  it('notifies length path for deep intermediate array extension and custom equals signals', () => {
    const kernel = createReactiveKernel()
    kernel.setReactiveScheduling('sync')

    const nested = kernel.createSignal({ rows: [{ name: 'a' }] as Array<{ name: string }> })
    const nestedLengths: unknown[] = []
    const nestedEffect = kernel.createEffect(() => {
      nestedLengths.push(nested.getPath('rows.length'))
    })
    nested.setPath(['rows', 1, 'name'], 'b')
    expect(nestedLengths).toEqual([1, 2])
    nestedEffect.dispose()
    nested.dispose()

    const withEquals = kernel.createSignal(
      { items: ['a', 'b'] as string[] },
      { equals: (prev, next) => prev === next },
    )
    const equalsLengths: unknown[] = []
    const equalsEffect = kernel.createEffect(() => {
      equalsLengths.push(withEquals.getPath('items.length'))
    })
    withEquals.setPath(['items', 2], 'c')
    expect(equalsLengths).toEqual([2, 3])
    equalsEffect.dispose()
    withEquals.dispose()
  })
})

describe('BUG-RX-12: setOwnerValue ignores disposed owners without leaking storage', () => {
  it('ignores writes to disposed or unknown owners and cleans up active owner values on disposal', () => {
    const key = Symbol('owner-value')

    const activeOwner = createOwner()
    setOwnerValue(activeOwner, key, { value: 1 })
    expect(getOwnerValue(activeOwner, key)).toEqual({ value: 1 })

    disposeOwner(activeOwner)
    expect(getOwnerValue(activeOwner, key)).toBeUndefined()

    // Writing after disposal is ignored and does not re-populate storage.
    setOwnerValue(activeOwner, key, { value: 2 })
    expect(getOwnerValue(activeOwner, key)).toBeUndefined()

    // Fresh owner disposed before any write.
    const disposedOwner = createOwner()
    disposeOwner(disposedOwner)
    setOwnerValue(disposedOwner, key, { big: true })
    expect(getOwnerValue(disposedOwner, key)).toBeUndefined()

    // Writing during unmounted lifecycle (after disposed flag is set) is also ignored.
    const lifecycleOwner = createOwner()
    runWithOwner(lifecycleOwner, () => {
      registerOwnerLifecycle('unmounted', () => {
        setOwnerValue(lifecycleOwner, key, { leaked: true })
      })
    })
    disposeOwner(lifecycleOwner)
    expect(getOwnerValue(lifecycleOwner, key)).toBeUndefined()

    // Nonexistent owner id.
    setOwnerValue(999_999, key, { ghost: true })
    expect(getOwnerValue(999_999, key)).toBeUndefined()
  })
})
