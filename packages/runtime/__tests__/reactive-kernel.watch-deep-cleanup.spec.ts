import { describe, expect, it } from 'vitest'

import { ReactiveEffectRuntime, onWatcherCleanup } from '../src/runtime-core/reactive-kernel/effect'
import { createSignal } from '../src/runtime-core/reactive-kernel/signal'
import {
  watchDeepSignal,
  watchEffect,
  watchFn,
  watchSignal,
} from '../src/runtime-core/reactive-kernel/watch'

describe('watchDeepSignal snapshot isolation and watcher cleanup lifecycle', () => {
  it('triggers watchDeepSignal with previous snapshot when source mutates in-place via setPath or mutatePath', () => {
    const runtime = new ReactiveEffectRuntime()
    runtime.setScheduling('sync')

    const tokenA = new WeakMap<object, string>()
    const tokenB = new WeakMap<object, string>()
    const source = createSignal(runtime, {
      user: { name: 'A', count: 1 },
      items: ['x'],
      tags: new Set(['t1']),
      meta: new Map<string, number>([['k1', 1]]),
      createdAt: new Date(1000),
      pattern: /foo/g,
      atomic: tokenA,
    })

    const calls: Array<{
      nextName: string
      prevName: string | undefined
      nextCount: number
      prevCount: number | undefined
      nextItems: string[]
      prevItems: string[] | undefined
      prevSnapshot: ReturnType<typeof source.get> | undefined
    }> = []

    const handle = watchDeepSignal(runtime, source, (next, previous) => {
      calls.push({
        nextName: next.user.name,
        prevName: previous?.user.name,
        nextCount: next.user.count,
        prevCount: previous?.user.count,
        nextItems: [...next.items],
        prevItems: previous ? [...previous.items] : undefined,
        prevSnapshot: previous,
      })
    })

    source.setPath(['user', 'name'], 'B')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      nextName: 'B',
      prevName: 'A',
      nextCount: 1,
      prevCount: 1,
      nextItems: ['x'],
      prevItems: ['x'],
    })

    source.updatePath(['user', 'count'], value => (value as number) + 1)
    expect(calls).toHaveLength(2)
    expect(calls[1]).toMatchObject({
      nextName: 'B',
      prevName: 'B',
      nextCount: 2,
      prevCount: 1,
    })
    // Earlier previous snapshot stays isolated from subsequent in-place mutations.
    expect(calls[0]!.prevSnapshot?.user.name).toBe('A')
    expect(calls[0]!.prevSnapshot?.user.count).toBe(1)

    source.mutatePath(['items'], value => {
      ;(value as string[]).push('y')
    })
    expect(calls).toHaveLength(3)
    expect(calls[2]).toMatchObject({
      nextItems: ['x', 'y'],
      prevItems: ['x'],
    })

    // In-place no-op mutation where resulting value equals previous snapshot must not trigger.
    source.mutatePath(['user'], value => {
      ;(value as { name: string }).name = 'B'
    })
    expect(calls).toHaveLength(3)

    // Deep mutations on Set, Map, Date and RegExp fields also trigger with cloned previous values.
    source.mutatePath(['tags'], value => {
      ;(value as Set<string>).add('t2')
    })
    expect(calls).toHaveLength(4)
    expect([...(calls[3]!.prevSnapshot?.tags ?? [])]).toEqual(['t1'])

    source.mutatePath(['meta'], value => {
      ;(value as Map<string, number>).set('k2', 2)
    })
    expect(calls).toHaveLength(5)
    expect(calls[4]!.prevSnapshot?.meta.has('k2')).toBe(false)

    source.mutatePath(['createdAt'], value => {
      ;(value as Date).setTime(2000)
    })
    expect(calls).toHaveLength(6)
    expect(calls[5]!.prevSnapshot?.createdAt.getTime()).toBe(1000)

    source.setPath(['pattern'], /bar/i)
    expect(calls).toHaveLength(7)
    expect(calls[6]!.prevSnapshot?.pattern.source).toBe('foo')
    expect(calls[6]!.prevSnapshot?.pattern.flags).toBe('g')

    // Non-cloneable atomic references are preserved by identity and trigger when replaced.
    expect(calls[6]!.prevSnapshot?.atomic).toBe(tokenA)
    source.setPath(['atomic'], tokenB)
    expect(calls).toHaveLength(8)
    expect(calls[7]!.prevSnapshot?.atomic).toBe(tokenA)

    handle.dispose()

    // Self-referential cyclic objects must clone and compare without stack overflow.
    interface CyclicNode {
      label: string
      self?: CyclicNode
      refs: CyclicNode[]
    }
    const cyclic: CyclicNode = { label: 'init', refs: [] }
    cyclic.self = cyclic
    cyclic.refs.push(cyclic)

    const cyclicSignal = createSignal(runtime, cyclic)
    const cyclicEvents: Array<{ next: string; prev: string | undefined; selfPreserved: boolean }> =
      []
    const cyclicHandle = watchDeepSignal(runtime, cyclicSignal, (next, previous) => {
      cyclicEvents.push({
        next: next.label,
        prev: previous?.label,
        selfPreserved: previous !== undefined && previous.self === previous,
      })
    })

    cyclicSignal.setPath(['label'], 'updated')
    expect(cyclicEvents).toEqual([{ next: 'updated', prev: 'init', selfPreserved: true }])

    // No-op mutatePath on cyclic object does not falsely trigger.
    cyclicSignal.mutatePath([], value => {
      ;(value as CyclicNode).label = 'updated'
    })
    expect(cyclicEvents).toHaveLength(1)

    cyclicHandle.dispose()
  })

  it('retains active onWatcherCleanup when dependency triggers but watched value is unchanged', () => {
    const runtime = new ReactiveEffectRuntime()
    runtime.setScheduling('sync')

    const record = createSignal(runtime, { id: 1, noise: 0 })
    const untrackedInCleanup = createSignal(runtime, 'idle')
    const events: string[] = []

    const fnHandle = watchFn(
      runtime,
      () => {
        const current = record.get()
        return current.id
      },
      (next, previous) => {
        events.push(`handler:${String(previous)}>${next}`)
        onWatcherCleanup(runtime, () => {
          untrackedInCleanup.get()
          events.push(`cleanup:${next}`)
        })
      },
      { immediate: true },
    )

    expect(events).toEqual(['handler:undefined>1'])

    // Trigger dependency with same derived watched value (`id` stays 1).
    record.set({ id: 1, noise: 1 })
    record.set({ id: 1, noise: 2 })
    expect(events).toEqual(['handler:undefined>1'])

    // Actual value change flushes previous handler cleanup right before running the new handler.
    record.set({ id: 2, noise: 2 })
    expect(events).toEqual(['handler:undefined>1', 'cleanup:1', 'handler:1>2'])

    // Reading a signal inside cleanup must not register it as a watcher dependency.
    untrackedInCleanup.set('changed')
    expect(events).toEqual(['handler:undefined>1', 'cleanup:1', 'handler:1>2'])

    // Another unchanged trigger keeps cleanup:2 active until dispose.
    record.set({ id: 2, noise: 3 })
    expect(events).toEqual(['handler:undefined>1', 'cleanup:1', 'handler:1>2'])

    fnHandle.dispose()
    expect(events).toEqual(['handler:undefined>1', 'cleanup:1', 'handler:1>2', 'cleanup:2'])

    // watchSignal with custom equals behaves the same way when value is considered unchanged.
    const bucketSource = createSignal(runtime, 10)
    const signalEvents: string[] = []
    const signalHandle = watchSignal(
      runtime,
      bucketSource,
      (next, previous) => {
        signalEvents.push(`sig:${String(previous)}>${next}`)
        onWatcherCleanup(runtime, () => {
          signalEvents.push(`sig-cleanup:${next}`)
        })
      },
      {
        immediate: true,
        equals: (prev, next) => Math.floor(prev / 10) === Math.floor(next / 10),
      },
    )

    bucketSource.set(15)
    expect(signalEvents).toEqual(['sig:undefined>10'])

    bucketSource.set(20)
    expect(signalEvents).toEqual(['sig:undefined>10', 'sig-cleanup:10', 'sig:15>20'])

    signalHandle.dispose()
    expect(signalEvents).toEqual([
      'sig:undefined>10',
      'sig-cleanup:10',
      'sig:15>20',
      'sig-cleanup:20',
    ])

    // watchEffect continues to flush onWatcherCleanup before every tracked re-run and on dispose.
    const effectSource = createSignal(runtime, 0)
    const effectEvents: string[] = []
    const effectHandle = watchEffect(runtime, () => {
      const value = effectSource.get()
      effectEvents.push(`effect:${value}`)
      onWatcherCleanup(runtime, () => {
        effectEvents.push(`effect-cleanup:${value}`)
      })
    })
    effectSource.set(1)
    effectHandle.dispose()
    expect(effectEvents).toEqual(['effect:0', 'effect-cleanup:0', 'effect:1', 'effect-cleanup:1'])
  })

  it('advances previous baseline even if watch handler throws', () => {
    const captured: unknown[] = []
    const runtime = new ReactiveEffectRuntime({
      onErrorCaptured: error => {
        captured.push(error)
        return true
      },
    })
    runtime.setScheduling('sync')

    // Case 1: immediate run throws -> first must become false and previous must advance to initial value.
    const immediateSource = createSignal(runtime, 'v0')
    const immediateCalls: Array<[string, string | undefined]> = []
    const immediateHandle = watchSignal(
      runtime,
      immediateSource,
      (next, previous) => {
        immediateCalls.push([next, previous])
        if (next === 'v0') throw new Error('immediate boom')
      },
      { immediate: true },
    )

    expect(captured).toHaveLength(1)
    immediateSource.set('v1')
    expect(immediateCalls).toEqual([
      ['v0', undefined],
      ['v1', 'v0'],
    ])
    immediateHandle.dispose()

    // Case 2: subsequent update throws -> previous must advance to the thrown run's value.
    const source = createSignal(runtime, 0)
    const calls: Array<[number, number | undefined]> = []
    const handle = watchSignal(runtime, source, (next, previous) => {
      calls.push([next, previous])
      if (next === 1) throw new Error('update boom')
    })

    source.set(1)
    expect(captured).toHaveLength(2)
    expect(calls).toEqual([[1, 0]])

    source.set(2)
    expect(calls).toEqual([
      [1, 0],
      [2, 1],
    ])
    handle.dispose()

    // Case 3: uncaught error caught by caller try/catch still advances previous baseline.
    const uncaughtRuntime = new ReactiveEffectRuntime()
    uncaughtRuntime.setScheduling('sync')
    const uncaughtSource = createSignal(uncaughtRuntime, 'a')
    const uncaughtCalls: Array<[string, string | undefined]> = []
    const uncaughtHandle = watchSignal(uncaughtRuntime, uncaughtSource, (next, previous) => {
      uncaughtCalls.push([next, previous])
      if (next === 'b') throw new Error('caller caught boom')
    })

    expect(() => uncaughtSource.set('b')).toThrow('caller caught boom')
    uncaughtSource.set('c')
    expect(uncaughtCalls).toEqual([
      ['b', 'a'],
      ['c', 'b'],
    ])
    uncaughtHandle.dispose()
  })
})
