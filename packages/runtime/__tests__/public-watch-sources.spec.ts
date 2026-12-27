// @vitest-environment jsdom
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'

import {
  batch,
  computed,
  effect,
  nextTick,
  ref,
  setReactiveScheduling,
  signal,
  watch as rueWatch,
  type WatchCallback,
  type WatchOptions,
} from '../../rue/src/index'
import {
  _$compiledStateSignal,
  createOwner,
  disposeOwner,
  runWithOwner,
  customRef,
  watch as browserWatch,
} from '../src/runtime-core/reactive.browser'
import { signal as createRootSignal } from '../src/runtime-core/compiled'
import * as reactiveEntry from '../src/compiler-runtime/entries/reactive'
import { watch as runtimeWatch } from '../src/index'
import { compileComponent } from './compiled-component-test-utils'
import { resolveCompilerCapability } from './compiler-capability-test-runtime'
import { _$createComponent } from '../src/compiled-component-call'

const disposals: Array<() => void> = []

afterEach(() => {
  for (const dispose of disposals.splice(0)) {
    try {
      dispose()
    } catch {}
  }
  document.body.innerHTML = ''
  vi.useRealTimers()
  setReactiveScheduling('frame')
})

describe('BUG-HK-11: public watch full source & options support', () => {
  it('exports the same full watch across @rue-js/rue, @rue-js/runtime, reactive.browser, and internal/reactive', () => {
    expect(rueWatch).toBe(runtimeWatch)
    expect(runtimeWatch).toBe(browserWatch)
    expect(browserWatch).toBe(reactiveEntry.watch)
    const removedEntries = ['watchFn', 'watchSignal', 'watchPath'] as const
    type PublicExport = keyof typeof import('@rue-js/rue') | keyof typeof import('@rue-js/runtime')
    expectTypeOf<Extract<(typeof removedEntries)[number], PublicExport>>().toBeNever()
    for (const removed of removedEntries) {
      expect(reactiveEntry).not.toHaveProperty(removed)
    }
  })

  it('watches ref, signal, computed, customRef, and getter sources', () => {
    setReactiveScheduling('sync')

    const countRef = ref(0)
    const labelSignal = signal('init')
    const doubled = computed(() => countRef.value * 2)
    let customVal = 10
    const custom = customRef<number>((track, trigger) => ({
      get() {
        track()
        return customVal
      },
      set(next) {
        customVal = next
        trigger()
      },
    }))

    const refEvents: Array<[number, number | undefined]> = []
    const sigEvents: Array<[string, string | undefined]> = []
    const compEvents: Array<[number, number | undefined]> = []
    const customEvents: Array<[number, number | undefined]> = []
    const getterEvents: Array<[string, string | undefined]> = []

    const h1 = rueWatch(countRef, (next, prev) => {
      refEvents.push([next, prev])
    })
    const h2 = browserWatch(
      labelSignal,
      (next, prev) => {
        sigEvents.push([next, prev])
      },
      { immediate: true },
    )
    const h3 = runtimeWatch(doubled, (next, prev) => {
      compEvents.push([next, prev])
    })
    const h4 = rueWatch(custom, (next, prev) => {
      customEvents.push([next, prev])
    })
    const h5 = rueWatch(
      () => `${labelSignal.get()}:${countRef.value}`,
      (next, prev) => {
        getterEvents.push([next, prev])
      },
    )
    disposals.push(
      () => h1.dispose(),
      () => h2.dispose(),
      () => h3.dispose(),
      () => h4.dispose(),
      () => h5.dispose(),
    )

    expect(sigEvents).toEqual([['init', undefined]])

    countRef.value = 1
    countRef.value = 2
    labelSignal.set('next')
    custom.value = 20

    expect(refEvents).toEqual([
      [1, 0],
      [2, 1],
    ])
    expect(sigEvents).toEqual([
      ['init', undefined],
      ['next', 'init'],
    ])
    expect(compEvents).toEqual([
      [2, 0],
      [4, 2],
    ])
    expect(customEvents).toEqual([[20, 10]])
    expect(getterEvents).toEqual([
      ['init:1', 'init:0'],
      ['init:2', 'init:1'],
      ['next:2', 'init:2'],
    ])
  })

  it.for(['signal', 'getter', 'path'] as const)(
    'uses the same depth and previous-value rules for a %s source',
    (kind, { onTestFinished }) => {
      const value = { count: 0, nested: { n: 0 } }
      const root = signal(value)
      const parent = signal({ value, sibling: 0 })
      const state = kind === 'path' ? parent : root
      const prefix = kind === 'path' ? ['value'] : []
      const source =
        kind === 'path'
          ? () => parent.getPath('value')
          : kind === 'getter'
            ? () => root.get()
            : root
      const deep = vi.fn()
      const limited = vi.fn()
      const shallow = vi.fn()
      const handles = [
        rueWatch(source, deep, { deep: true, immediate: true, flush: 'sync' }),
        rueWatch(source, limited, { deep: 1, flush: 'sync' }),
        rueWatch(source, shallow, { deep: false, flush: 'sync' }),
      ]
      onTestFinished(() => {
        handles.forEach(handle => handle.dispose())
        parent.dispose()
        root.dispose()
      })

      expect(deep).toHaveBeenCalledExactlyOnceWith(value, undefined, expect.any(Function))
      parent.setPath('sibling', 1)
      expect(deep).toHaveBeenCalledTimes(1)
      state.setPath([...prefix, 'nested', 'n'], 1)
      expect(limited).not.toHaveBeenCalled()
      expect(deep.mock.calls[1]![1]).toEqual({ count: 0, nested: { n: 0 } })
      state.setPath([...prefix, 'count'], 1)
      expect(deep.mock.calls[2]![0]).toBe(value)
      expect(deep.mock.calls[2]![1]).toEqual({ count: 0, nested: { n: 1 } })
      expect(limited.mock.calls[0]![1].nested).toBe(value.nested)
      expect(shallow).not.toHaveBeenCalled()
    },
  )

  it('reads compact signal values in single and multi-source watches', ({ onTestFinished }) => {
    const slot = createRootSignal(1)
    const single = vi.fn()
    const multi = vi.fn()
    const a = rueWatch(slot, single, { flush: 'sync' })
    const b = rueWatch([slot], multi, { flush: 'sync' })
    onTestFinished(() => {
      a.dispose()
      b.dispose()
      slot.dispose()
    })
    slot.set(2)
    expect(single).toHaveBeenCalledExactlyOnceWith(2, 1, expect.any(Function))
    expect(multi).toHaveBeenCalledExactlyOnceWith([2], [1], expect.any(Function))
  })

  it('tracks records with a get method alongside readable handles and Maps', () => {
    setReactiveScheduling('sync')
    const x = ref(0)
    const y = ref(1)
    const get = vi.fn(() => 'label')
    const record = { x, get }
    const readable = { get: () => y.value }
    const map = new Map([['x', x]])
    const direct = vi.fn()
    const multi = vi.fn()
    const shallow = vi.fn()
    const boundary = vi.fn()
    const handles = [
      rueWatch(record, direct, { deep: true }),
      rueWatch([record, readable, map] as const, multi),
      rueWatch(record, shallow, { deep: false }),
      rueWatch({ record }, boundary, { deep: 1 }),
    ]
    disposals.push(() => handles.forEach(handle => handle.dispose()))
    x.value++
    expect(direct).toHaveBeenCalledOnce()
    expect(direct.mock.calls[0]![0]).toBe(record)
    expect(direct.mock.calls[0]![1]).toEqual({ x: 0, get })
    expect(multi).toHaveBeenCalledOnce()
    expect(multi.mock.calls[0]![0]).toEqual([record, 1, map])
    y.value++
    expect(multi).toHaveBeenCalledTimes(2)
    expect(multi.mock.calls[1]![0][1]).toBe(2)
    expect(shallow).not.toHaveBeenCalled()
    expect(boundary).not.toHaveBeenCalled()
    expect(get).not.toHaveBeenCalled()
  })

  it('watches multi-source arrays and delivers new/old value arrays cleanly', () => {
    setReactiveScheduling('sync')

    const count = ref(1)
    const name = signal('a')
    const doubled = computed(() => count.value * 2)

    const immediateLog: Array<{
      next: [number, string, number, string]
      prev: [number | undefined, string | undefined, number | undefined, string | undefined]
    }> = []

    const handle = rueWatch(
      [count, name, () => doubled.value, 'const'] as const,
      (
        [nextCount, nextName, nextDoubled, nextConst],
        [prevCount, prevName, prevDoubled, prevConst],
      ) => {
        immediateLog.push({
          next: [nextCount, nextName, nextDoubled, nextConst],
          prev: [prevCount, prevName, prevDoubled, prevConst],
        })
      },
      { immediate: true },
    )
    disposals.push(() => handle.dispose())

    expect(immediateLog).toEqual([
      {
        next: [1, 'a', 2, 'const'],
        prev: [undefined, undefined, undefined, undefined],
      },
    ])

    count.value = 2
    expect(immediateLog[1]).toEqual({
      next: [2, 'a', 4, 'const'],
      prev: [1, 'a', 2, 'const'],
    })

    batch(() => {
      count.value = 5
      name.set('b')
    })
    expect(immediateLog).toHaveLength(3)
    expect(immediateLog[2]).toEqual({
      next: [5, 'b', 10, 'const'],
      prev: [2, 'a', 4, 'const'],
    })
  })

  it('watches reactive objects and deep state with snapshot isolation and numeric depth', () => {
    setReactiveScheduling('sync')

    // 1. Direct object with nested ref + reactive getter
    const inner = ref(1)
    const extra = signal('x')
    const reactiveObj = {
      inner,
      get computedLabel() {
        return `${extra.get()}-${inner.value}`
      },
    }
    const objSnapshots: Array<{ nextInner: number; prevInner: unknown; nextLabel: string }> = []
    const hObj = rueWatch(reactiveObj, (next, prev) => {
      objSnapshots.push({
        nextInner: next.inner.value,
        prevInner: (prev as any)?.inner,
        nextLabel: next.computedLabel,
      })
    })
    disposals.push(() => hObj.dispose())

    inner.value = 2
    extra.set('y')
    expect(objSnapshots).toEqual([
      { nextInner: 2, prevInner: 1, nextLabel: 'x-2' },
      { nextInner: 2, prevInner: 2, nextLabel: 'y-2' },
    ])

    // 2. Path-aware state signal with deep: true (including Map/Set and cyclic references)
    interface DeepState {
      user: { name: string }
      entries: Map<string, number>
      self?: DeepState
    }
    const initial: DeepState = {
      user: { name: 'Alice' },
      entries: new Map([['a', 1]]),
    }
    initial.self = initial
    const state = _$compiledStateSignal(initial)
    disposals.push(() => state.dispose())

    const deepEvents: Array<{
      nextName: string
      prevName: string | undefined
      mapVal: number | undefined
    }> = []
    const hDeep = rueWatch(
      state,
      (next, prev) => {
        deepEvents.push({
          nextName: next.user.name,
          prevName: prev?.user.name,
          mapVal: next.entries.get('b'),
        })
      },
      { deep: true },
    )
    disposals.push(() => hDeep.dispose())

    state.setPath(['user', 'name'], 'Bob')
    state.mutatePath(['entries'], map => {
      ;(map as Map<string, number>).set('b', 2)
    })
    // No-op mutation should not trigger
    state.mutatePath(['user'], user => {
      ;(user as { name: string }).name = 'Bob'
    })

    expect(deepEvents).toEqual([
      { nextName: 'Bob', prevName: 'Alice', mapVal: undefined },
      { nextName: 'Bob', prevName: 'Bob', mapVal: 2 },
    ])

    // 3. Numeric deep depth limits traversal depth
    const topRef = ref(0)
    const nestedRef = ref(0)
    const layered = { top: topRef, nested: { leaf: nestedRef } }
    let depth1Runs = 0
    const hDepth1 = rueWatch(
      layered,
      () => {
        depth1Runs += 1
      },
      { deep: 1 },
    )
    disposals.push(() => hDepth1.dispose())

    nestedRef.value = 1
    expect(depth1Runs).toBe(0)
    topRef.value = 1
    expect(depth1Runs).toBe(1)

    // 4. deep: false disables traversal on plain object
    const ignoredRef = ref(0)
    const plain = { v: ignoredRef }
    let disabledRuns = 0
    const hDisabled = rueWatch(
      plain,
      () => {
        disabledRuns += 1
      },
      { deep: false },
    )
    disposals.push(() => hDisabled.dispose())
    ignoredRef.value = 1
    expect(disabledRuns).toBe(0)
  })

  it('supports flush: sync and flush: post scheduling semantics', async () => {
    // flush: 'sync' fires immediately even under microtask scheduling
    setReactiveScheduling('microtask')
    const syncSource = ref(0)
    const syncSeen: number[] = []
    const hSync = rueWatch(
      syncSource,
      next => {
        syncSeen.push(next)
      },
      { flush: 'sync' },
    )
    disposals.push(() => hSync.dispose())

    syncSource.value = 1
    expect(syncSeen).toEqual([1])

    // flush: 'post' runs after normal effects under sync scheduling and coalesces mutations
    setReactiveScheduling('sync')
    const count = ref(0)
    const log: string[] = []
    const hPost = rueWatch(
      count,
      (next, prev) => {
        log.push(`post:${String(prev)}->${next}`)
      },
      { flush: 'post' },
    )
    const hEff = effect(() => {
      log.push(`effect:${count.value}`)
    })
    disposals.push(
      () => hPost.dispose(),
      () => hEff.dispose(),
    )

    expect(log).toEqual(['effect:0'])
    count.value = 1
    count.value = 2
    expect(log).toEqual(['effect:0', 'effect:1', 'effect:2'])
    await nextTick()
    expect(log).toEqual(['effect:0', 'effect:1', 'effect:2', 'post:0->2'])

    // flush: 'post' with immediate: true defers initial callback until post-flush
    const imm = ref('hello')
    const immLog: Array<[string, string | undefined]> = []
    const hImmPost = rueWatch(
      imm,
      (next, prev) => {
        immLog.push([next, prev])
      },
      { immediate: true, flush: 'post' },
    )
    disposals.push(() => hImmPost.dispose())
    expect(immLog).toEqual([])
    await nextTick()
    expect(immLog).toEqual([['hello', undefined]])

    // flush: 'post' under microtask scheduling runs after normal effect flush
    setReactiveScheduling('microtask')
    const micro = ref(0)
    const order: string[] = []
    const hMicroEff = effect(() => {
      order.push(`eff:${micro.value}`)
    })
    const hMicroPost = rueWatch(
      micro,
      next => {
        order.push(`post:${next}`)
      },
      { flush: 'post' },
    )
    disposals.push(
      () => hMicroEff.dispose(),
      () => hMicroPost.dispose(),
    )
    micro.value = 1
    expect(order).toEqual(['eff:0'])
    await nextTick()
    expect(order).toEqual(['eff:0', 'eff:1', 'post:1'])
  })

  it('supports onCleanup callback, returned cleanup, unchanged retention, once, debounce, and owner disposal', () => {
    setReactiveScheduling('sync')

    const record = signal({ id: 1, noise: 0 })
    const untrackedSignal = signal('a')
    const events: string[] = []

    const options: WatchOptions<number> = { immediate: true }
    const cb: WatchCallback<number> = (next, prev, onCleanup) => {
      events.push(`run:${String(prev)}->${next}`)
      untrackedSignal.get()
      onCleanup(() => {
        untrackedSignal.get()
        events.push(`onCleanup:${next}`)
      })
      return () => {
        events.push(`returnCleanup:${next}`)
      }
    }

    const owner = createOwner()
    runWithOwner(owner, () => {
      rueWatch(() => record.get().id, cb, options)
    })

    expect(events).toEqual(['run:undefined->1'])

    // Unchanged derived value must keep active cleanups intact
    record.set({ id: 1, noise: 1 })
    expect(events).toEqual(['run:undefined->1'])

    // Reading untrackedSignal in callback/cleanup must not re-trigger watch
    untrackedSignal.set('b')
    expect(events).toEqual(['run:undefined->1'])

    // Real change flushes previous cleanups before next run
    record.set({ id: 2, noise: 1 })
    expect(events).toEqual(['run:undefined->1', 'onCleanup:1', 'returnCleanup:1', 'run:1->2'])

    // Disposing owner stops watch and flushes active cleanups
    disposeOwner(owner)
    expect(events).toEqual([
      'run:undefined->1',
      'onCleanup:1',
      'returnCleanup:1',
      'run:1->2',
      'onCleanup:2',
      'returnCleanup:2',
    ])
    record.set({ id: 3, noise: 2 })
    expect(events).toHaveLength(6)

    // once: true runs once and does not prematurely cancel registered cleanup
    const onceRef = ref(0)
    const onceEvents: string[] = []
    const hOnce = rueWatch(
      onceRef,
      (next, _prev, onCleanup) => {
        onceEvents.push(`once:${next}`)
        onCleanup(() => onceEvents.push(`once-cleanup:${next}`))
      },
      { once: true },
    )
    onceRef.value = 1
    onceRef.value = 2
    expect(onceEvents).toEqual(['once:1'])
    hOnce.dispose()
    expect(onceEvents).toEqual(['once:1', 'once-cleanup:1'])

    // debounce resets timer on staggered writes and cancels on dispose
    vi.useFakeTimers()
    const debounced = ref(0)
    const debouncedEvents: Array<[number, number | undefined]> = []
    const hDebounced = rueWatch(
      debounced,
      (next, prev) => {
        debouncedEvents.push([next, prev])
      },
      { debounce: 20 },
    )
    debounced.value = 1
    vi.advanceTimersByTime(10)
    debounced.value = 2
    vi.advanceTimersByTime(19)
    expect(debouncedEvents).toEqual([])
    vi.advanceTimersByTime(1)
    expect(debouncedEvents).toEqual([[2, 0]])
    debounced.value = 3
    hDebounced.dispose()
    vi.advanceTimersByTime(50)
    expect(debouncedEvents).toEqual([[2, 0]])
  })

  it('works in compiled TSX components importing ref/signal/watch from @rue-js/rue', () => {
    setReactiveScheduling('sync')
    const code = compileComponent(`
      import { ref, signal, watch } from '@rue-js/rue';
      export const log = [];
      export const View = () => {
        const count = ref(0);
        const tag = signal('a');
        watch(count, (next, prev) => {
          log.push('ref:' + prev + '->' + next);
        });
        watch([count, tag], ([c, t], [pc, pt]) => {
          log.push('arr:' + pc + '/' + pt + '->' + c + '/' + t);
        });
        return (
          <div>
            <button id="inc" onClick={() => { count.value++; }}>+</button>
            <button id="tag" onClick={() => { tag.set('b'); }}>tag</button>
          </div>
        );
      };
    `)
    const module = { exports: {} as any }
    new Function('require', 'module', 'exports', code)(
      (id: string) => {
        const capability = resolveCompilerCapability(id)
        if (capability) return capability
        throw new Error(`Unexpected generated import: ${id}`)
      },
      module,
      module.exports,
    )
    const root = _$createComponent(module.exports.View, {})
    disposals.push(() => root.dispose())
    root.__rue_compiled_mount(document.body)

    ;(document.querySelector('#inc') as HTMLButtonElement).click()
    ;(document.querySelector('#tag') as HTMLButtonElement).click()

    expect(module.exports.log).toEqual(['ref:0->1', 'arr:0/a->1/a', 'arr:1/a->1/b'])
  })
})
