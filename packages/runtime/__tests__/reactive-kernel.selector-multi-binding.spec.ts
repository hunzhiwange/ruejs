import { describe, expect, it } from 'vitest'

import {
  createOwner,
  createSelector,
  disposeOwner,
  signal,
  withOwnerContext,
} from '../src/runtime-core/compiled'
import { nextTick } from '../src/runtime-core/reactive.browser'
import {
  _$selectorCleanupRegistry,
  createSelectorSubscriptions,
  type SelectorKeyCleanup,
} from '../src/runtime-core/reactive-kernel/selector'

const untrack = <T>(callback: () => T): T => callback()

describe('selector subscribeKeyUnique multi-binding retention and notification', () => {
  it('notifies all callbacks registered via subscribeKeyUnique for the same row key', async () => {
    const selected = signal(1)
    const owner = createOwner()
    let isSelected!: ReturnType<typeof createSelector<number>>
    withOwnerContext(owner, () => {
      isSelected = createSelector(() => selected.get())
    })

    const classStates: boolean[] = []
    const ariaStates: boolean[] = []
    const badgeStates: boolean[] = []
    const otherRowStates: boolean[] = []

    const disposeClass = isSelected.subscribeKeyUnique(1, () => {
      classStates.push(isSelected(1))
    })
    const disposeAria = isSelected.subscribeKeyUnique(1, () => {
      ariaStates.push(isSelected(1))
    })
    const disposeBadge = isSelected.subscribeKeyUnique(1, () => {
      badgeStates.push(isSelected(1))
    })
    const disposeOther = isSelected.subscribeKeyUnique(2, () => {
      otherRowStates.push(isSelected(2))
    })

    expect(classStates).toEqual([true])
    expect(ariaStates).toEqual([true])
    expect(badgeStates).toEqual([true])
    expect(otherRowStates).toEqual([false])

    // Switch selection away from key 1 to key 2
    selected.set(2)
    await nextTick()
    expect(classStates).toEqual([true, false])
    expect(ariaStates).toEqual([true, false])
    expect(badgeStates).toEqual([true, false])
    expect(otherRowStates).toEqual([false, true])

    // Switch selection back to key 1
    selected.set(1)
    await nextTick()
    expect(classStates).toEqual([true, false, true])
    expect(ariaStates).toEqual([true, false, true])
    expect(badgeStates).toEqual([true, false, true])
    expect(otherRowStates).toEqual([false, true, false])

    // Switch to an unsubscribed key 3
    selected.set(3)
    await nextTick()
    expect(classStates).toEqual([true, false, true, false])
    expect(ariaStates).toEqual([true, false, true, false])
    expect(badgeStates).toEqual([true, false, true, false])
    expect(otherRowStates).toEqual([false, true, false])

    disposeClass()
    disposeAria()
    disposeBadge()
    disposeOther()
    disposeOwner(owner)
  })

  it('disposes individual callback without dropping sibling bindings on the same key and supports batch registry clear', () => {
    const subscriptions = createSelectorSubscriptions<number>(untrack)
    let firstRuns = 0
    let secondRuns = 0
    let thirdRuns = 0
    let singleRowRuns = 0

    const disposeFirst = subscriptions.subscribeKeyUnique(1, () => {
      firstRuns += 1
    }) as SelectorKeyCleanup
    const disposeSecond = subscriptions.subscribeKeyUnique(1, () => {
      secondRuns += 1
    }) as SelectorKeyCleanup
    const disposeThird = subscriptions.subscribeKeyUnique(1, () => {
      thirdRuns += 1
    }) as SelectorKeyCleanup
    const disposeSingle = subscriptions.subscribeKeyUnique(2, () => {
      singleRowRuns += 1
    }) as SelectorKeyCleanup

    expect(firstRuns).toBe(1)
    expect(secondRuns).toBe(1)
    expect(thirdRuns).toBe(1)
    expect(singleRowRuns).toBe(1)

    // Dispose first callback; second and third must stay active
    disposeFirst()
    disposeFirst()
    subscriptions.notify(1, 2)
    expect(firstRuns).toBe(1)
    expect(secondRuns).toBe(2)
    expect(thirdRuns).toBe(2)
    expect(singleRowRuns).toBe(2)

    // Dispose second callback; third must still receive updates
    disposeSecond()
    subscriptions.notify(2, 1)
    expect(firstRuns).toBe(1)
    expect(secondRuns).toBe(2)
    expect(thirdRuns).toBe(3)
    expect(singleRowRuns).toBe(3)

    // Identical previous/next keys notify each subscriber only once
    subscriptions.notify(1, 1)
    expect(thirdRuns).toBe(4)

    // Disposing the last remaining callback removes the key entry cleanly
    disposeThird()
    subscriptions.notify(1, 3)
    expect(thirdRuns).toBe(4)

    // Re-subscribe multiple callbacks on key 1 and verify batch cleanup registry clears all keys
    let batchMultiA = 0
    let batchMultiB = 0
    const disposeMultiA = subscriptions.subscribeKeyUnique(1, () => {
      batchMultiA += 1
    }) as SelectorKeyCleanup
    const disposeMultiB = subscriptions.subscribeKeyUnique(1, () => {
      batchMultiB += 1
    }) as SelectorKeyCleanup

    const registry = disposeMultiB[_$selectorCleanupRegistry]
    expect(registry).toBeDefined()
    expect(disposeSingle[_$selectorCleanupRegistry]).toBe(registry)
    expect(disposeMultiA[_$selectorCleanupRegistry]).toBe(registry)
    expect(disposeFirst[_$selectorCleanupRegistry]).toBe(registry)

    registry!.clear()
    subscriptions.notify(1, 2)
    expect(batchMultiA).toBe(1)
    expect(batchMultiB).toBe(1)
    expect(singleRowRuns).toBe(3)

    // Safe to call individual cleanups after batch clear
    disposeMultiA()
    disposeMultiB()
    disposeSingle()
  })

  it('rolls back a throwing subscribeKeyUnique binding without dropping existing sibling callbacks', () => {
    const subscriptions = createSelectorSubscriptions<number>(untrack)
    let siblingRuns = 0
    let throwingSingleRuns = 0
    let throwingSiblingRuns = 0

    // Single binding throwing on initial run rolls back cleanly
    expect(() =>
      subscriptions.subscribeKeyUnique(10, () => {
        throwingSingleRuns += 1
        throw new Error('single setup failed')
      }),
    ).toThrow('single setup failed')
    subscriptions.notify(10, 11)
    expect(throwingSingleRuns).toBe(1)

    // Existing sibling callback survives when a second binding on the same key throws
    const disposeSibling = subscriptions.subscribeKeyUnique(1, () => {
      siblingRuns += 1
    })
    expect(() =>
      subscriptions.subscribeKeyUnique(1, () => {
        throwingSiblingRuns += 1
        throw new Error('sibling setup failed')
      }),
    ).toThrow('sibling setup failed')

    expect(siblingRuns).toBe(1)
    expect(throwingSiblingRuns).toBe(1)

    subscriptions.notify(1, 2)
    expect(siblingRuns).toBe(2)
    expect(throwingSiblingRuns).toBe(1)

    disposeSibling()
    subscriptions.notify(2, 1)
    expect(siblingRuns).toBe(2)
  })
})

describe.each(['subscribeKey', 'subscribeKeyUnique'] as const)('%s registration lifetime', kind => {
  it('ignores repeated cleanup after replacing the last binding', () => {
    const sub = createSelectorSubscriptions<number>(untrack)
    let runs = 0
    const off = sub[kind](1, () => {})
    off()
    sub[kind](1, () => runs++)
    off()
    sub.notify(1, 2)
    expect(runs).toBe(2)
  })

  it('skips a removed next key and defers same-key replacements until the next notification', () => {
    const sub = createSelectorSubscriptions<number>(untrack)
    const calls: string[] = []
    let replace = false
    const sibling = () => calls.push('sibling')
    const first = () => {
      calls.push('first')
      if (!replace) return
      replace = false
      offFirst()
      offSibling()
      offNext()
      sub[kind](1, first)
      sub[kind](1, sibling)
    }
    const offFirst = sub[kind](1, first)
    const offSibling = sub[kind](1, sibling)
    const offNext = sub[kind](2, () => calls.push('next'))
    replace = true
    sub.notify(1, 2)
    expect(calls).toEqual(['first', 'sibling', 'next', 'first', 'first', 'sibling'])
    calls.length = 0
    sub.notify(2, 1)
    expect(calls).toEqual(['first', 'sibling'])
  })

  it('deduplicates live callbacks and rolls back only the failed registration', () => {
    const sub = createSelectorSubscriptions<number>(untrack)
    let runs = 0
    const callback = () => {
      if (++runs === 2) throw new Error('setup')
    }
    const off = sub[kind](1, callback)
    expect(() => sub[kind](1, callback)).toThrow('setup')
    sub.notify(1, 2)
    expect(runs).toBe(3)
    const other = sub[kind](2, callback)
    sub.notify(1, 2)
    expect(runs).toBe(5)
    off()
    other()
    sub.notify(2, 1)
    expect(runs).toBe(5)
  })

  it('only runs the initial read for bindings added by a direct subscriber', () => {
    const sub = createSelectorSubscriptions<number>(untrack)
    let runs = 0
    let ready = false
    sub.subscribe(() => {
      sub.track(1)
      if (ready) sub[kind](2, () => runs++)
    })
    ready = true
    sub.notify(1, 2)
    expect(runs).toBe(1)
  })
})

it('keeps a replacement alive after an in-flight registry clear and stale batch disposal', () => {
  const sub = createSelectorSubscriptions<number>(untrack)
  let runs = 0
  const callback = () => runs++
  let ready = false
  sub.subscribeKeyUnique(1, () => {
    if (!ready) return
    ready = false
    registry.clear()
    sub.subscribeKeyUnique(2, callback)
    registry.disposeHandles!([old])
  })
  const old: SelectorKeyCleanup = sub.subscribeKeyUnique(2, callback)
  const registry = old[_$selectorCleanupRegistry]!
  ready = true
  sub.notify(1, 2)
  expect(runs).toBe(2)
  sub.notify(2, 1)
  expect(runs).toBe(3)
})

it.each(['subscribeKey', 'subscribeKeyUnique'] as const)(
  '%s finishes a key switch before rethrowing the original error',
  kind => {
    const sub = createSelectorSubscriptions<number>(untrack)
    const calls: number[] = []
    const failure = new Error('old row')
    let armed = false
    sub[kind](1, () => {
      calls.push(1)
      if (armed) throw failure
    })
    sub[kind](2, () => calls.push(2))

    armed = true
    let caught: unknown
    try {
      sub.notify(1, 2)
    } catch (error) {
      caught = error
    }
    expect(caught).toBe(failure)
    expect(calls).toEqual([1, 2, 1, 2])
    expect(sub.track(1)).toBe(false)

    armed = false
    sub.notify(2, 1)
    expect(calls).toEqual([1, 2, 1, 2, 2, 1])
  },
)

it('collects selector failures in dispatch order and skips bindings removed mid-update', () => {
  const sub = createSelectorSubscriptions<number>(untrack)
  const calls: string[] = []
  const direct = new Error('direct')
  const keyed = new Error('keyed')
  const unique = new Error('unique')
  let armed = false
  sub.subscribe(() => {
    sub.track(1)
    calls.push('direct')
    if (armed) throw direct
  })
  sub.subscribe(() => {
    sub.track(2)
    calls.push('second')
  })
  const shared = () => {
    calls.push('shared')
    if (armed) {
      remove()
      throw keyed
    }
  }
  sub.subscribeKey(1, shared)
  const remove = sub.subscribeKey(1, () => calls.push('removed'))
  sub.subscribeKey(1, () => calls.push('sibling'))
  sub.subscribeKey(2, shared)
  sub.subscribeKeyUnique(1, () => {
    calls.push('unique')
    if (armed) throw unique
  })
  sub.subscribeKeyUnique(2, () => calls.push('next'))

  calls.length = 0
  armed = true
  let caught: unknown
  try {
    sub.notify(1, 2)
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(AggregateError)
  const errors = (caught as AggregateError).errors
  expect(errors).toHaveLength(3)
  expect(errors[0]).toBe(direct)
  expect(errors[1]).toBe(keyed)
  expect(errors[2]).toBe(unique)
  expect(calls).toEqual(['direct', 'second', 'shared', 'sibling', 'unique', 'next'])
  expect(sub.track(1)).toBe(false)

  calls.length = 0
  armed = false
  sub.notify(2, 1)
  expect(calls).toEqual(['second', 'direct', 'shared', 'sibling', 'next', 'unique'])
})
