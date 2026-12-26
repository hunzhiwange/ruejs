// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { ReactiveEffectRuntime } from '../src/runtime-core/reactive-kernel/effect'
import { createSignal } from '../src/runtime-core/reactive-kernel/signal'
import {
  _$compiledStateRoot,
  _$compiledStateDelete,
  _$compiledStateMember,
  _$compiledStateMutator,
  setReactiveScheduling,
} from '../src/runtime-core/compiled'
import { mountCompiledFixture } from './compiled-component-test-utils'

it('follows shared objects from either path and rebinds after branch and root replacement', () => {
  const runtime = new ReactiveEffectRuntime()
  runtime.setScheduling('sync')
  const shared = { n: 0 }
  const unrelated = vi.fn(() => 9)
  const state = createSignal(runtime, {
    a: shared,
    b: shared,
    get other() {
      return unrelated()
    },
  })
  const seen: unknown[] = []
  runtime.createEffect(() => {
    seen.push(state.getPath('b.n'))
  })
  runtime.createEffect(() => {
    state.getPath('other')
  })
  state.setPath('a.n', 1)
  expect(seen).toEqual([0, 1])
  const pairs: unknown[][] = []
  runtime.createEffect(() => {
    pairs.push([state.getPath('a.n'), state.getPath('b.n')])
  })
  state.setPath('b.n', 2)
  state.setPath('a', { n: 5 })
  state.setPath('a.n', 6)
  state.setPath('a', shared)
  state.setPath('a.n', 3)
  expect(pairs).toEqual([
    [1, 1],
    [2, 2],
    [5, 2],
    [6, 2],
    [2, 2],
    [3, 3],
  ])
  expect(seen).toEqual([0, 1, 2, 3])
  expect(unrelated).toHaveBeenCalledTimes(1)
  const next = { n: 3 }
  state.set({ a: next, b: next, other: 9 })
  state.setPath('a.n', 4)
  expect(seen).toEqual([0, 1, 2, 3, 4])
  state.dispose()
})

it('notifies descendant observers through a cycle and array observers through an alias', () => {
  const runtime = new ReactiveEffectRuntime()
  runtime.setScheduling('sync')
  const shared = {
    rows: [0, 1],
    get self() {
      return this
    },
  }
  const state = createSignal(runtime, { a: shared, b: shared })
  const reads = vi.fn()
  runtime.createEffect(() => {
    state.trackPath('b.self', true)
    reads()
  })
  const seen: unknown[][] = []
  runtime.createEffect(() => {
    seen.push([state.getPath('b.rows.length'), state.getPath('b.rows.1')])
  })
  state.setPath('a.self.rows.length', 1)
  state.setPath('a.rows.1', 5)
  expect(seen).toEqual([
    [2, 1],
    [1, undefined],
    [2, 5],
  ])
  expect(reads).toHaveBeenCalledTimes(3)
  state.dispose()
})

it('publishes a missing intermediate container through its observed alias', () => {
  const runtime = new ReactiveEffectRuntime()
  runtime.setScheduling('sync')
  const shared = {}
  const state = createSignal(runtime, { a: shared, b: shared })
  const seen: unknown[] = []
  runtime.createEffect(() => {
    seen.push(state.getPath('b.profile'))
  })
  state.setPath('a.profile.name', 'Lin')
  expect(seen).toEqual([undefined, { name: 'Lin' }])
  state.dispose()
})

it('updates compiled DOM through an unobserved alias for assignment, deletion and array mutation', () => {
  const app = mountCompiledFixture(`
    import { useState } from '@rue-js/rue'
    export let increment, remove, reverse
    export let getterCalls = 0
    export function View() {
      const shared = { n: 0, rows: [0, 1] }
      const [state] = useState({ get a() { getterCalls++; return shared }, b: shared })
      increment = () => state.a.n++
      remove = () => delete state.a.n
      reverse = () => state.a.rows.reverse()
      return <p>{state.b.n}/{state.b.rows[0]}</p>
    }
  `)
  try {
    expect(app.host.textContent).toBe('0/0')
    app.exports.increment()
    expect(app.host.textContent).toBe('1/0')
    expect(app.exports.remove()).toBe(true)
    expect(app.host.textContent).toBe('/0')
    app.exports.reverse()
    expect(app.host.textContent).toBe('/1')
    expect(app.exports.getterCalls).toBe(3)
  } finally {
    app.dispose()
    setReactiveScheduling('frame')
  }
})

it('dispatches native push through an observed alias and respects array overrides', () => {
  const runtime = new ReactiveEffectRuntime()
  runtime.setScheduling('sync')
  const rows = ['A']
  const state = createSignal<unknown>(runtime, { rows, alias: rows })
  const ref = _$compiledStateMember(_$compiledStateRoot(state))('rows')
  const lengths: unknown[] = []
  runtime.createEffect(() => {
    lengths.push(state.getPath('alias.length'))
  })
  expect(_$compiledStateMutator(ref, 'push')('B')).toBe(2)
  expect(lengths).toEqual([1, 2])
  rows.push = function () {
    expect(this).toBe(rows)
    return 42
  }
  expect(_$compiledStateMutator(ref, 'push')('C')).toBe(42)
  expect(lengths).toEqual([1, 2])
  state.dispose()
})

it('tracks custom method reads and captures the getter and receiver before arguments', () => {
  const runtime = new ReactiveEffectRuntime()
  runtime.setScheduling('sync')
  const calls: string[] = []
  const tool = {
    tag: 'ok',
    push() {
      return this.tag
    },
    get reverse() {
      calls.push('getter')
      return function (this: unknown, arg: string) {
        expect(this).toBe(tool)
        calls.push('call')
        return arg + '!'
      }
    },
  }
  const state = createSignal<unknown>(runtime, { tool })
  const ref = _$compiledStateMember(_$compiledStateRoot(state))('tool')
  const seen: unknown[] = []
  runtime.createEffect(() => {
    seen.push(_$compiledStateMutator(ref, 'push')())
  })
  state.setPath('tool.tag', 'updated')
  expect(seen).toEqual(['ok', 'updated'])
  const argument = () => {
    calls.push('argument')
    Object.defineProperty(tool, 'reverse', { value: 0 })
    return 'yes'
  }
  expect(_$compiledStateMutator(ref, 'reverse')(argument())).toBe('yes!')
  expect(calls).toEqual(['getter', 'argument', 'call'])
  const sideEffect = vi.fn()
  expect(() => _$compiledStateMutator(ref, 'reverse')(sideEffect())).toThrow(TypeError)
  expect(sideEffect).toHaveBeenCalledOnce()
  const failure = new Error('push')
  tool.push = () => {
    throw failure
  }
  expect(() => _$compiledStateMutator(ref, 'push')()).toThrow(failure)
  state.dispose()
})

it('skips optional deletion keys and only notifies after removing an own property', () => {
  const runtime = new ReactiveEffectRuntime()
  runtime.setScheduling('sync')
  const obj = { n: 'A' }
  const getter = vi.fn(() => obj)
  const state = createSignal<unknown>(runtime, {
    get obj() {
      return getter()
    },
    absent: null,
  })
  const root = _$compiledStateRoot(state)
  const member = _$compiledStateMember(root)
  const seen: unknown[] = []
  runtime.createEffect(() => {
    seen.push(state.getPath('obj.n'))
  })
  const membership: boolean[] = []
  runtime.createEffect(() => {
    state.trackPath('obj', true)
    membership.push('n' in obj)
  })
  const key = vi.fn(() => 'n')
  const remove = (field: string) =>
    _$compiledStateMember(member(field), true, _$compiledStateDelete)?.(key()) ?? true
  expect(remove('absent')).toBe(true)
  expect(key).not.toHaveBeenCalled()
  expect(remove('obj')).toBe(true)
  getter.mockClear()
  expect(remove('obj')).toBe(true)
  expect(getter).toHaveBeenCalledOnce()
  expect(key).toHaveBeenCalledTimes(2)
  expect(seen).toEqual(['A', undefined])
  expect(membership).toEqual([true, false])
  const skipped = _$compiledStateMember(member('absent'), true)?.(key())
  expect(_$compiledStateMember(skipped, false, _$compiledStateDelete)?.(key()) ?? true).toBe(true)
  expect(key).toHaveBeenCalledTimes(2)
  expect(() => _$compiledStateMember(skipped)(key())).toThrow(TypeError)
  expect(key).toHaveBeenCalledTimes(3)
  state.dispose()
})
