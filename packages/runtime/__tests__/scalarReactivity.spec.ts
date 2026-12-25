import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from '../src/compiler-runtime/compact-reactivity'
import {
  _$compiledBridgeSignal,
  _$compiledScalarEffect,
  _$compiledScalarRoot,
  _$compiledScalarSignal,
  _$compiledScalarText,
} from '../src/compiler-runtime/scalar-reactivity'
import { effect, setReactiveScheduling, untrack } from '../src/runtime-core/compiled'

afterEach(() => {
  setReactiveScheduling('frame')
})

describe('compiler scalar reactivity', () => {
  it.each(['effect', 'text'] as const)(
    'releases subscriptions when initial %s evaluation throws',
    kind => {
      const value = _$compiledScalarSignal('ready')
      const failure = new Error('initial evaluation')
      const earlier = vi.fn(() => value.get())
      const read = vi.fn(() => {
        value.get()
        throw failure
      })
      const root = _$compiledScalarRoot(() => {
        _$compiledScalarEffect(earlier)
        if (kind === 'effect') _$compiledScalarEffect(read)
        else _$compiledScalarText(document.createTextNode(''), read)
        return [null, null]
      })
      expect(() => root.__rue_compiled_mount(document.createElement('div'))).toThrow(failure)
      expect(() => value.set('after')).not.toThrow()
      expect(read).toHaveBeenCalledTimes(1)
      expect(earlier).toHaveBeenCalledTimes(1)
      root.dispose()
    },
  )

  it('drops stale conditional dependencies', () => {
    const chooseLeft = _$compiledScalarSignal(true)
    const left = _$compiledScalarSignal('left')
    const right = _$compiledScalarSignal('right')
    const values: string[] = []
    _$compiledScalarEffect(() => values.push(chooseLeft.get() ? left.get() : right.get()))

    chooseLeft.set(false)
    left.set('stale')
    right.set('next')

    expect(values).toEqual(['left', 'right', 'next'])
  })

  it('unsubscribes escaped signals when the root is disposed', () => {
    const value = _$compiledScalarSignal('ready')
    const write = vi.fn(() => value.get())
    const parent = document.createElement('div')
    const root = _$compiledScalarRoot(host => {
      const node = document.createTextNode('')
      host?.appendChild(node)
      _$compiledScalarEffect(write)
      return [node, node]
    })

    root.__rue_compiled_mount(parent)
    expect(write).toHaveBeenCalledTimes(1)
    root.dispose()
    value.set('after')

    expect(write).toHaveBeenCalledTimes(1)
    expect(parent.childNodes).toHaveLength(0)
  })

  it('propagates lazy and pre-warmed computed updates to scalar text and effects without leaking upstream reads', () => {
    const source = _$compiledBridgeSignal(1)
    let parityRuns = 0
    const isPositive = computed(() => {
      parityRuns += 1
      return source.get() > 0
    })
    const label = computed(() => (isPositive.get() ? 'pos' : 'neg'))

    // Pre-warm computed chain outside any scalar subscriber (mirrors compiled setup untrack reads).
    expect(untrack(() => label.get())).toBe('pos')
    expect(parityRuns).toBe(1)

    const textNode = document.createTextNode('')
    const effectObserved: string[] = []
    const root = _$compiledScalarRoot(() => {
      _$compiledScalarText(textNode, () => label.get())
      _$compiledScalarEffect(() => {
        effectObserved.push(label.get())
      })
      return [textNode, textNode]
    })

    root.__rue_compiled_mount(document.createElement('div'))
    expect(textNode.textContent).toBe('pos')
    expect(effectObserved).toEqual(['pos'])

    // Upstream change that keeps computed output equal must not spuriously re-run scalar subscribers.
    source.set(5)
    expect(parityRuns).toBe(2)
    expect(textNode.textContent).toBe('pos')
    expect(effectObserved).toEqual(['pos'])

    // Upstream change that flips computed output updates scalar text and effect immediately.
    source.set(-2)
    expect(textNode.textContent).toBe('neg')
    expect(effectObserved).toEqual(['pos', 'neg'])

    // After disposing scalar subscribers, computed returns to lazy evaluation.
    root.dispose()
    const runsAfterDispose = parityRuns
    source.set(10)
    expect(parityRuns).toBe(runsAfterDispose)

    label.dispose()
    isPositive.dispose()
    source.dispose()
  })

  it('notifies both kernel effects and scalar subscribers in sync mode when sharing a computed', () => {
    setReactiveScheduling('sync')
    const state = ref({ mode: 'alpha', count: 3 })
    const summary = computed(() => `${state.value.mode}:${state.value.count * 10}`)

    const kernelSeen: string[] = []
    const scalarSeen: string[] = []
    const stopKernel = effect(() => {
      kernelSeen.push(summary.get())
    })
    const stopScalar = _$compiledScalarEffect(() => {
      scalarSeen.push(summary.get())
    })

    expect(kernelSeen).toEqual(['alpha:30'])
    expect(scalarSeen).toEqual(['alpha:30'])

    state.value = { mode: 'omega', count: 7 }
    expect(kernelSeen).toEqual(['alpha:30', 'omega:70'])
    expect(scalarSeen).toEqual(['alpha:30', 'omega:70'])

    stopScalar.dispose()
    stopKernel.dispose()
    summary.dispose()
    state.dispose()
  })
})
