// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { ReactiveEffectRuntime } from '../src/runtime-core/reactive-kernel/effect'
import { createSignal } from '../src/runtime-core/reactive-kernel/signal'
import {
  _$compiledStateRoot as root,
  _$compiledStateMember as member,
  _$compiledStateMutator as mutator,
} from '../src/runtime-core/compiled'

describe('round 6 / 07 optional array calls', () => {
  it('K09 propagates an earlier short circuit only within the same chain', () => {
    const state = createSignal<unknown>(new ReactiveEffectRuntime(), null)
    const key = vi.fn(() => 'items')
    const arg = vi.fn()
    const ref = member(root(state), true)?.(key())
    expect(mutator(ref, 'push', false)?.(arg())).toBeUndefined()
    expect(() => mutator(ref, 'push')(arg())).toThrow(TypeError)
    expect(() => mutator(ref, 'push', undefined, true)?.(arg())).toThrow(TypeError)
    expect(key).not.toHaveBeenCalled()
    expect(arg).not.toHaveBeenCalled()
    state.dispose()
  })

  it.each([null, undefined])('K03/K08 skips a %s receiver only for optional access', items => {
    const state = createSignal<unknown>(new ReactiveEffectRuntime(), { items })
    const ref = member(root(state))('items')
    const arg = vi.fn()
    expect(mutator(ref, 'push', true)?.(arg())).toBeUndefined()
    expect(() => mutator(ref, 'push', false, true)?.(arg())).toThrow(TypeError)
    expect(arg).not.toHaveBeenCalled()
    state.dispose()
  })

  it('K04 skips only nullish methods and evaluates arguments before a call error', () => {
    const items: { push?: unknown } = {}
    const state = createSignal<unknown>(new ReactiveEffectRuntime(), { items })
    const ref = member(root(state))('items')
    const arg = vi.fn()
    const optional = () => mutator(ref, 'push', false, true)?.(arg())
    expect(optional()).toBeUndefined()
    items.push = null
    expect(optional()).toBeUndefined()
    expect(arg).not.toHaveBeenCalled()
    delete items.push
    expect(() => mutator(ref, 'push', true)?.(arg())).toThrow(TypeError)
    expect(arg).toHaveBeenCalledOnce()
    items.push = 0
    expect(optional).toThrow(TypeError)
    expect(arg).toHaveBeenCalledTimes(2)
    state.dispose()
  })

  it('captures a custom method and receiver once before argument side effects', () => {
    const order: string[] = []
    const items = {
      get push() {
        order.push('method')
        return function (this: unknown, value: number) {
          expect(this).toBe(items)
          order.push('call')
          return value + 1
        }
      },
    }
    const state = createSignal<unknown>(new ReactiveEffectRuntime(), {
      get items() {
        order.push('receiver')
        return items
      },
    })
    const key = () => {
      order.push('key')
      return 'items'
    }
    const failure = new Error('push')
    const arg = () => {
      order.push('argument')
      Object.defineProperty(items, 'push', {
        value: () => {
          throw failure
        },
      })
      return 41
    }
    const ref = member(root(state), true)?.(key())
    expect(mutator(ref, 'push', true, true)?.(arg())).toBe(42)
    expect(order).toEqual(['key', 'receiver', 'method', 'argument', 'call'])
    expect(() => mutator(ref, 'push', true, true)?.()).toThrow(failure)
    state.dispose()
  })

  it('publishes one native mutation and preserves an array override', () => {
    const runtime = new ReactiveEffectRuntime()
    runtime.setScheduling('sync')
    const items = ['A']
    const state = createSignal<unknown>(runtime, { items })
    const ref = member(root(state))('items')
    const seen: unknown[][] = []
    runtime.createEffect(() => {
      seen.push([state.getPath('items.length'), state.getPath('items.1')])
    })
    expect(mutator(ref, 'push', true, true)?.('B')).toBe(2)
    expect(items).toEqual(['A', 'B'])
    items.push = function () {
      expect(this).toBe(items)
      return 99
    }
    expect(mutator(ref, 'push', false, true)?.('C')).toBe(99)
    expect(items.length).toBe(2)
    expect(seen).toEqual([
      [1, undefined],
      [2, 'B'],
    ])
    state.dispose()
  })
})
