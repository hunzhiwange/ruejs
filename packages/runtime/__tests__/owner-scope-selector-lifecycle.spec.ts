// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  __rueGetCompiledReactiveDebugState,
  createOwner,
  createSelector,
  disposeOwner,
  effect,
  getCurrentOwner,
  registerOwnerLifecycle,
  runOwnerLifecycle,
  runWithOwner,
  setReactiveScheduling,
  signal,
  untrack,
  withOwnerContext,
} from '../src/runtime-core/compiled'
import { computed } from '../src/reactivity/index'
import {
  onBeforeMount,
  onBeforeUnmount,
  onBeforeUpdate,
  onUnmounted,
  onUpdated,
} from '../src/compiler-runtime/hooks'
import { _$compiledScalarEffect } from '../src/compiler-runtime/scalar-reactivity'
import {
  createReactiveRuntimeStateStorage,
  stateCurrentScopeId,
  statePopScope,
  statePopScopeFrame,
  statePushScope,
  statePushScopeFrame,
  stateRemoveScope,
} from '../src/runtime-core/reactive-kernel/runtime-state-core'

afterEach(() => {
  setReactiveScheduling('frame')
})

describe('owner scope stack disposal alignment (BUG-RX-04)', () => {
  it('keeps parent owner scope frame intact when child owner disposes itself inside runWithOwner', () => {
    setReactiveScheduling('sync')
    expect(computed(() => 0).value).toBe(0)

    const a = createOwner()
    let b!: number
    let ownedByB!: ReturnType<typeof signal<number>>

    runWithOwner(a, () => {
      b = createOwner()
      runWithOwner(b, () => {
        const c = createOwner()
        runWithOwner(c, () => {
          disposeOwner(c)
        })
        ownedByB = signal(0)
      })
    })

    const seen: number[] = []
    const watcher = effect(() => {
      seen.push(ownedByB.get())
    })
    disposeOwner(b)
    ownedByB.set(1)
    watcher.dispose()
    disposeOwner(a)

    expect(seen).toEqual([0])
  })

  it('keeps grandparent scope intact when inner runWithOwner disposes parent owner', () => {
    setReactiveScheduling('sync')
    expect(computed(() => 0).value).toBe(0)

    const root = createOwner()
    let ownedByRoot!: ReturnType<typeof signal<number>>

    runWithOwner(root, () => {
      const parent = createOwner()
      runWithOwner(parent, () => {
        const child = createOwner()
        runWithOwner(child, () => {
          disposeOwner(parent)
        })
      })
      ownedByRoot = signal(0)
    })

    const seen: number[] = []
    const watcher = effect(() => {
      seen.push(ownedByRoot.get())
    })
    disposeOwner(root)
    ownedByRoot.set(1)
    watcher.dispose()

    expect(seen).toEqual([0])
  })

  it('restores re-entered outer owner scope when an intermediate owner is disposed', () => {
    setReactiveScheduling('sync')
    expect(computed(() => 0).value).toBe(0)

    const a = createOwner()
    let ownedByA!: ReturnType<typeof signal<number>>

    runWithOwner(a, () => {
      const b = createOwner()
      runWithOwner(b, () => {
        runWithOwner(a, () => {
          disposeOwner(b)
        })
      })
      ownedByA = signal(10)
    })

    const seen: number[] = []
    const watcher = effect(() => {
      seen.push(ownedByA.get())
    })
    disposeOwner(a)
    ownedByA.set(20)
    watcher.dispose()

    expect(seen).toEqual([10])
  })

  it('matches scope stack frames by identity and expectedScopeId in runtime-state-core', () => {
    const state = createReactiveRuntimeStateStorage()
    const frameA = statePushScopeFrame(state, 1)
    const frameB = statePushScopeFrame(state, 2)
    stateRemoveScope(state, 2)

    expect(statePopScopeFrame(state, frameB)).toBe(false)
    expect(stateCurrentScopeId(state)).toBe(1)

    statePushScope(state, 3)
    expect(statePopScope(state, 999)).toBeUndefined()
    expect(stateCurrentScopeId(state)).toBe(3)
    expect(statePopScope(state, 3)).toBe(3)
    expect(stateCurrentScopeId(state)).toBe(1)
    expect(statePopScopeFrame(state, frameA)).toBe(true)
    expect(stateCurrentScopeId(state)).toBeUndefined()
  })
})

describe('disposeOwner re-entrancy guard (BUG-RX-09)', () => {
  it('makes re-entrant disposeOwner inside beforeUnmount idempotent while keeping owner context active', () => {
    const owner = createOwner()
    let beforeUnmountCalls = 0
    let unmountedCalls = 0
    let reentryResult: boolean | undefined
    let activeOwnerDuringBeforeUnmount: number | undefined

    runWithOwner(owner, () => {
      registerOwnerLifecycle('beforeUnmount', () => {
        beforeUnmountCalls += 1
        activeOwnerDuringBeforeUnmount = getCurrentOwner()
        reentryResult = disposeOwner(owner)
      })
      registerOwnerLifecycle('unmounted', () => {
        unmountedCalls += 1
      })
    })

    expect(disposeOwner(owner)).toBe(true)
    expect(disposeOwner(owner)).toBe(false)
    expect(beforeUnmountCalls).toBe(1)
    expect(unmountedCalls).toBe(1)
    expect(reentryResult).toBe(false)
    expect(activeOwnerDuringBeforeUnmount).toBe(owner)
  })

  it('prevents mutual parent-child recursion when child beforeUnmount disposes parent', () => {
    const events: string[] = []
    const parent = createOwner()
    let child!: number

    runWithOwner(parent, () => {
      registerOwnerLifecycle('beforeUnmount', () => {
        events.push('parent:beforeUnmount')
      })
      registerOwnerLifecycle('unmounted', () => {
        events.push('parent:unmounted')
      })
      child = createOwner()
      runWithOwner(child, () => {
        registerOwnerLifecycle('beforeUnmount', () => {
          events.push('child:beforeUnmount')
          disposeOwner(parent)
        })
        registerOwnerLifecycle('unmounted', () => {
          events.push('child:unmounted')
        })
      })
    })

    expect(disposeOwner(child)).toBe(true)
    expect(events.filter(event => event === 'child:beforeUnmount')).toHaveLength(1)
    expect(events.filter(event => event === 'child:unmounted')).toHaveLength(1)
    expect(events.filter(event => event === 'parent:beforeUnmount')).toHaveLength(1)
    expect(events.filter(event => event === 'parent:unmounted')).toHaveLength(1)
  })
})

describe('createSelector key flag ownership and orphan cleanup (BUG-RX-05 / BUG-HK-03)', () => {
  it('stays reactive for a key after the first reader owner is disposed (with and without scope runtime)', () => {
    setReactiveScheduling('sync')
    expect(computed(() => 0).value).toBe(0)

    const selected = signal(1)
    const root = createOwner()
    const isSelected = withOwnerContext(root, () => createSelector(() => selected.get()))!

    const row1 = withOwnerContext(root, () => createOwner())!
    withOwnerContext(row1, () => {
      effect(() => {
        isSelected(2)
      })
    })
    disposeOwner(row1)

    const seen: boolean[] = []
    const row2 = withOwnerContext(root, () => createOwner())!
    withOwnerContext(row2, () => {
      effect(() => {
        seen.push(isSelected(2))
      })
    })

    selected.set(2)
    selected.set(3)
    disposeOwner(row2)
    disposeOwner(root)

    expect(seen).toEqual([false, true, false])
  })

  it('preserves shared key flag while sibling readers remain and releases node when last reader unsubscribes', () => {
    setReactiveScheduling('sync')
    const selected = signal(1)
    const root = createOwner()
    const isSelected = runWithOwner(root, () => createSelector(() => selected.get()))!

    const baselineNodes = __rueGetCompiledReactiveDebugState().nodeCount

    // Untracked reads must not allocate or retain per-key flag nodes
    expect(untrack(() => isSelected(42))).toBe(false)
    expect(__rueGetCompiledReactiveDebugState().nodeCount).toBe(baselineNodes)

    const rowA = createOwner()
    const rowB = createOwner()
    const seenA: boolean[] = []
    const seenB: boolean[] = []

    runWithOwner(rowA, () => {
      effect(() => {
        seenA.push(isSelected(2))
      })
    })
    runWithOwner(rowB, () => {
      effect(() => {
        seenB.push(isSelected(2))
      })
    })

    disposeOwner(rowA)
    selected.set(2)
    expect(seenA).toEqual([false])
    expect(seenB).toEqual([false, true])

    disposeOwner(rowB)
    expect(__rueGetCompiledReactiveDebugState().nodeCount).toBe(baselineNodes)

    disposeOwner(root)
    expect(isSelected(2)).toBe(true)
  })

  it('tracks and cleans up scalar effect subscribers cleanly', () => {
    setReactiveScheduling('sync')
    const selected = signal(1)
    const root = createOwner()
    const isSelected = runWithOwner(root, () => createSelector(() => selected.get()))!
    const baselineNodes = __rueGetCompiledReactiveDebugState().nodeCount

    const seen: boolean[] = []
    const scalar = _$compiledScalarEffect(() => {
      seen.push(isSelected(2))
    })

    selected.set(2)
    expect(seen).toEqual([false, true])

    scalar.dispose()
    selected.set(1)
    expect(seen).toEqual([false, true])
    expect(__rueGetCompiledReactiveDebugState().nodeCount).toBe(baselineNodes)

    disposeOwner(root)
  })
})

describe('ownerless lifecycle hook isolation (BUG-HK-08)', () => {
  it('ignores lifecycle hooks registered outside an active owner without leaking to subsequent owners', () => {
    const strayBeforeMount = vi.fn()
    const strayBeforeUpdate = vi.fn()
    const strayUpdated = vi.fn()
    const strayBeforeUnmount = vi.fn()
    const strayUnmounted = vi.fn()

    expect(registerOwnerLifecycle('mounted', vi.fn())).toBe(false)
    onBeforeMount(strayBeforeMount)
    onBeforeUpdate(strayBeforeUpdate)
    onUpdated(strayUpdated)
    onBeforeUnmount(strayBeforeUnmount)
    onUnmounted(strayUnmounted)

    const unrelatedOwner = createOwner()
    runOwnerLifecycle(unrelatedOwner, 'beforeMount')
    runOwnerLifecycle(unrelatedOwner, 'mounted')
    runOwnerLifecycle(unrelatedOwner, 'beforeUpdate')
    runOwnerLifecycle(unrelatedOwner, 'updated')
    disposeOwner(unrelatedOwner)

    expect(strayBeforeMount).not.toHaveBeenCalled()
    expect(strayBeforeUpdate).not.toHaveBeenCalled()
    expect(strayUpdated).not.toHaveBeenCalled()
    expect(strayBeforeUnmount).not.toHaveBeenCalled()
    expect(strayUnmounted).not.toHaveBeenCalled()
  })

  it('still runs lifecycle hooks registered inside an active owner', () => {
    const events: string[] = []
    const owner = createOwner()

    runWithOwner(owner, () => {
      expect(registerOwnerLifecycle('beforeMount', () => events.push('beforeMount'))).toBe(true)
      expect(registerOwnerLifecycle('mounted', () => events.push('mounted'))).toBe(true)
      expect(registerOwnerLifecycle('beforeUnmount', () => events.push('beforeUnmount'))).toBe(true)
      expect(registerOwnerLifecycle('unmounted', () => events.push('unmounted'))).toBe(true)
    })

    runOwnerLifecycle(owner, 'beforeMount')
    runOwnerLifecycle(owner, 'mounted')
    disposeOwner(owner)

    expect(events).toEqual(['beforeMount', 'mounted', 'beforeUnmount', 'unmounted'])
  })
})
