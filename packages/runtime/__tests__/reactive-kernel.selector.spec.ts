import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  createOwner,
  createSelector,
  disposeOwner,
  effect,
  runWithOwner,
  setReactiveScheduling,
  signal,
} from '../src/runtime-core/compiled'
import { createSelectorSubscriptions } from '../src/runtime-core/reactive-kernel/selector'

const untrack = <T>(callback: () => T): T => callback()

describe('shared selector subscriptions', () => {
  it('retains other selector dependencies when one selector is disposed', () => {
    const first = createSelectorSubscriptions<number>(untrack)
    const second = createSelectorSubscriptions<number>(untrack)
    let runs = 0
    const dispose = first.subscribe(() => {
      runs++
      first.track(1)
      second.track(2)
    })
    first.dispose()
    second.notify(2, 3)
    expect(runs).toBe(2)
    dispose()
    second.notify(2, 3)
    expect(runs).toBe(2)
  })

  it('refreshes dynamic keys and invokes a subscriber only once per selection change', () => {
    const selector = createSelectorSubscriptions<number>(untrack)
    let key = 1
    let runs = 0
    const dispose = selector.subscribe(() => {
      runs++
      selector.track(key)
      selector.track(key + 1)
    })
    key = 3
    selector.notify(1, 2)
    expect(runs).toBe(2)
    selector.notify(1, 2)
    expect(runs).toBe(2)
    selector.notify(3, 4)
    expect(runs).toBe(3)
    dispose()
  })

  it('detaches a callback that throws during subscription', () => {
    const selector = createSelectorSubscriptions<number>(untrack)
    let runs = 0
    expect(() =>
      selector.subscribe(() => {
        runs++
        selector.track(1)
        throw new Error('setup failed')
      }),
    ).toThrow('setup failed')
    selector.notify(1, 2)
    expect(runs).toBe(1)
  })
})

describe('selector flag equality', () => {
  let owner: ReturnType<typeof createOwner>
  beforeEach(() => {
    setReactiveScheduling('sync')
    owner = createOwner()
  })
  afterEach(() => {
    disposeOwner(owner)
    setReactiveScheduling('frame')
  })

  it.each([
    ['positive', 0, -0],
    ['negative', -0, 0],
  ] as const)('matches direct reads with %s zero first', (_, first, second) => {
    runWithOwner(owner, () => {
      const source = signal(0)
      const selected = createSelector(() => source.get())
      const read = () => [selected(first), selected(second)]
      const positive = [Object.is(first, 0), Object.is(second, 0)]
      const negative = [Object.is(first, -0), Object.is(second, -0)]
      expect(read()).toEqual(positive)
      const seen: boolean[][] = []
      effect(() => {
        seen.push(read())
      })
      expect(read()).toEqual(positive)
      source.set(-0)
      expect(read()).toEqual(negative)
      source.set(1)
      source.set(2)
      expect(read()).toEqual([false, false])
      source.set(0)
      expect(read()).toEqual(positive)
      expect(seen).toEqual([positive, negative, [false, false], positive])
    })
  })

  it('releases and recreates one zero flag while the other stays tracked', () => {
    const source = signal(0)
    const positive: boolean[] = []
    const negative: boolean[] = []
    runWithOwner(owner, () => {
      const selected = createSelector(() => source.get())
      const trackNegative = () =>
        effect(() => {
          negative.push(selected(-0))
        })
      effect(() => {
        positive.push(selected(0))
      })
      const watcher = trackNegative()
      source.set(-0)
      watcher.dispose()
      source.set(0)
      trackNegative()
      source.set(-0)
    })
    disposeOwner(owner)
    source.set(0)
    source.dispose()
    expect(positive).toEqual([true, false, true, false])
    expect(negative).toEqual([false, true, false, true])
  })

  it('keeps NaN stable and compares objects by reference', () => {
    runWithOwner(owner, () => {
      const key = {}
      const source = signal<number | object>(NaN)
      const selected = createSelector(() => source.get())
      const seen: boolean[][] = []
      effect(() => {
        seen.push([selected(NaN), selected(key)])
      })
      source.set(NaN)
      source.set({})
      source.set({})
      source.set(key)
      source.set(key)
      source.set(NaN)
      expect(seen).toEqual([
        [true, false],
        [false, false],
        [false, true],
        [true, false],
      ])
    })
  })
})
