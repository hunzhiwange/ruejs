// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import { _$mountCompiledSlotFactory } from '../src/compiler-runtime/block-factory'
import { createCompiledProps } from '../src/compiler-runtime/props'
import {
  _$compiledBridgeSignal,
  _$compiledScalarEffect,
  _$compiledScalarRoot,
  _$compiledScalarSignal,
  _$compiledScalarText,
} from '../src/compiler-runtime/scalar-reactivity'
import { effect, setReactiveScheduling } from '../src/runtime-core/compiled'

afterEach(() => {
  setReactiveScheduling('frame')
  document.body.innerHTML = ''
})

describe('scalar reactivity disposal guard (BUG-RX-07)', () => {
  it('skips execution and prevents resubscription when a sibling effect is disposed in the same notification', () => {
    const source = _$compiledScalarSignal(0)
    const seen: number[] = []
    let sub2: { dispose(): void } | undefined

    const sub1 = _$compiledScalarEffect(() => {
      if (source.get() === 1) sub2?.dispose()
    })
    sub2 = _$compiledScalarEffect(() => {
      seen.push(source.get())
    })

    expect(seen).toEqual([0])

    source.set(1)
    source.set(2)
    sub1.dispose()

    expect(seen).toEqual([0])
  })

  it('does not resubscribe when a scalar effect disposes itself before reading another signal', () => {
    const trigger = _$compiledScalarSignal(0)
    const trailing = _$compiledScalarSignal('a')
    const seen: string[] = []
    let self: { dispose(): void } | undefined

    self = _$compiledScalarEffect(() => {
      const step = trigger.get()
      if (step === 1) {
        self?.dispose()
        seen.push(`disposed:${trailing.get()}`)
        return
      }
      seen.push(`${step}:${trailing.get()}`)
    })

    expect(seen).toEqual(['0:a'])

    trigger.set(1)
    trailing.set('b')
    trigger.set(2)

    expect(seen).toEqual(['0:a', 'disposed:a'])
  })

  it('skips scalar text updates when its scalar root is disposed by an earlier subscriber', () => {
    const source = _$compiledScalarSignal('initial')
    const textNode = document.createTextNode('')
    let root: ReturnType<typeof _$compiledScalarRoot> | undefined

    const controller = _$compiledScalarEffect(() => {
      if (source.get() === 'stop') root?.dispose()
    })

    root = _$compiledScalarRoot(() => {
      _$compiledScalarText(textNode, () => source.get())
      return [textNode, textNode]
    })

    const host = document.createElement('div')
    root.__rue_compiled_mount(host)
    expect(textNode.textContent).toBe('initial')

    source.set('stop')
    source.set('after-stop')
    controller.dispose()

    expect(textNode.textContent).toBe('initial')
    expect(host.childNodes).toHaveLength(0)
  })

  it('prevents disposed scalar effects from running on bridged signals in the same notification', () => {
    const source = _$compiledBridgeSignal(0)
    const seen: number[] = []
    let sub2: { dispose(): void } | undefined

    const sub1 = _$compiledScalarEffect(() => {
      if (source.get() === 1) sub2?.dispose()
    })
    sub2 = _$compiledScalarEffect(() => {
      seen.push(source.get())
    })

    expect(seen).toEqual([0])

    source.set(1)
    source.set(2)
    sub1.dispose()
    source.dispose()

    expect(seen).toEqual([0])
  })
})

describe('createCompiledProps children factory comparison (BUG-DOM-10)', () => {
  it('notifies subscribers when switching between two different 3-arg functions', () => {
    setReactiveScheduling('sync')
    const slotA = (_t: unknown, _p: unknown, _o: unknown) => 'A'
    const slotB = (_t: unknown, _p: unknown, _o: unknown) => 'B'
    const controller = createCompiledProps<{ children: typeof slotA }>({ children: slotA })
    const seen: Array<typeof slotA> = []

    const stop = effect(() => {
      seen.push(controller.get('children') as typeof slotA)
    })

    controller.update({ children: slotB })

    expect(controller.get('children')).toBe(slotB)
    expect(seen).toEqual([slotA, slotB])

    stop.dispose()
    controller.dispose()
  })

  it('notifies subscribers when switching between two user 3-arg closures with identical source text', () => {
    setReactiveScheduling('sync')
    const makeRenderProp = (label: string) => (_t: unknown, _p: unknown, _o: unknown) => label
    const renderA = makeRenderProp('A')
    const renderB = makeRenderProp('B')
    const controller = createCompiledProps<{ children: typeof renderA }>({ children: renderA })
    const results: string[] = []

    const stop = effect(() => {
      const fn = controller.get('children') as typeof renderA
      results.push(fn(null, {}, null))
    })

    controller.update({ children: renderB })

    expect(controller.get('children')).toBe(renderB)
    expect(results).toEqual(['A', 'B'])

    stop.dispose()
    controller.dispose()
  })

  it('notifies subscribers when switching between two different compiled slot wrappers', () => {
    setReactiveScheduling('sync')
    const makeRoot = (label: string) => ({
      first: null,
      last: null,
      __rue_cleanup_bucket: [],
      __rue_compiled_mount: () => document.createTextNode(label),
      dispose: () => {},
    })
    const slotA = (target: any, slotProps: any, owner: any) => {
      const __slot1 = () => makeRoot('A')
      return target == null ? __slot1() : _$mountCompiledSlotFactory(target, owner, __slot1)
    }
    const slotB = (target: any, slotProps: any, owner: any) => {
      const __slot2 = () => makeRoot('B')
      return target == null ? __slot2() : _$mountCompiledSlotFactory(target, owner, __slot2)
    }

    const controller = createCompiledProps<{ children: typeof slotA }>({ children: slotA })
    const seen: unknown[] = []
    const stop = effect(() => {
      seen.push(controller.get('children'))
    })

    controller.update({ children: slotB })

    expect(controller.get('children')).toBe(slotB)
    expect(seen).toEqual([slotA, slotB])

    stop.dispose()
    controller.dispose()
  })

  it('keeps equivalent re-evaluated compiled default slot wrappers stable across sibling prop updates', () => {
    setReactiveScheduling('sync')
    const makeRoot = () => ({
      first: null,
      last: null,
      __rue_cleanup_bucket: [],
      __rue_compiled_mount: () => null,
      dispose: () => {},
    })
    const readProps = (label: string) => ({
      label,
      children: (target: any, slotProps: any, owner: any) => {
        const __slot1 = () => makeRoot()
        return target == null ? __slot1() : _$mountCompiledSlotFactory(target, owner, __slot1)
      },
    })

    const initial = readProps('one')
    const controller = createCompiledProps(initial)
    let childrenRuns = 0
    const labels: string[] = []

    const stopChildren = effect(() => {
      controller.get('children')
      childrenRuns += 1
    })
    const stopLabel = effect(() => {
      labels.push(controller.get('label') as string)
    })

    controller.update(readProps('two'))

    expect(childrenRuns).toBe(1)
    expect(controller.get('children')).toBe(initial.children)
    expect(labels).toEqual(['one', 'two'])

    stopChildren.dispose()
    stopLabel.dispose()
    controller.dispose()
  })

  it('handles minified compiled slot wrappers and Proxy-wrapped 3-arg functions safely', () => {
    setReactiveScheduling('sync')
    const mountMinified = _$mountCompiledSlotFactory
    const makeRoot = () => ({
      first: null,
      last: null,
      __rue_cleanup_bucket: [],
      __rue_compiled_mount: () => null,
      dispose: () => {},
    })
    const readMinified = () => ({
      children: (e: any, t: any, n: any) => {
        const r = () => makeRoot()
        return null == e ? r() : mountMinified(e, n, r)
      },
    })

    const first = readMinified()
    const controller = createCompiledProps<{ children: (...args: any[]) => unknown }>(first)
    let runs = 0
    const stop = effect(() => {
      controller.get('children')
      runs += 1
    })

    controller.update(readMinified())
    expect(runs).toBe(1)

    const proxied = new Proxy((_a: unknown, _b: unknown, _c: unknown) => 'proxied', {})
    controller.update({ children: proxied })
    expect(runs).toBe(2)
    expect(controller.get('children')).toBe(proxied)

    stop.dispose()
    controller.dispose()
  })
})
