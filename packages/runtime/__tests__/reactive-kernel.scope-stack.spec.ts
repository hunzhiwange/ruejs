// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'

import { ReactiveEffectRuntime, createEffect } from '../src/runtime-core/reactive-kernel/effect'
import { createReactiveKernel } from '../src/runtime-core/reactive-kernel/index'
import { ReactiveRuntimeState } from '../src/runtime-core/reactive-kernel/runtime-state'
import {
  statePopScope,
  statePushScope,
  stateRemoveScope,
} from '../src/runtime-core/reactive-kernel/runtime-state-core'
import { createSignal } from '../src/runtime-core/reactive-kernel/signal'
import { installSharedBridge } from '../src/runtime-core/vapor-bridge'

const originalBridge = globalThis.__rue_compiled_runtime_bridge

afterEach(() => {
  if (originalBridge === undefined) {
    Reflect.deleteProperty(globalThis, '__rue_compiled_runtime_bridge')
  } else {
    globalThis.__rue_compiled_runtime_bridge = originalBridge
  }
})

const createTestBridge = () => {
  Reflect.deleteProperty(globalThis, '__rue_compiled_runtime_bridge')
  const kernel = createReactiveKernel()
  let currentInstance: unknown = undefined
  const bridge = installSharedBridge({
    __rueCreateDetachedEffectScope: kernel.__rueCreateDetachedEffectScope,
    __rueDisposeEffectScope: kernel.__rueDisposeEffectScope,
    __rueGetCurrentEffectScope: kernel.__rueGetCurrentEffectScope,
    __ruePopEffectScope: kernel.__ruePopEffectScope,
    __ruePushEffectScope: kernel.__ruePushEffectScope,
    __rueBeginRenderDebugOwner: kernel.__rueBeginRenderDebugOwner,
    __rueEndRenderDebugOwner: kernel.__rueEndRenderDebugOwner,
    getCurrentInstance: () => currentInstance,
    setCurrentInstance: instance => {
      currentInstance = instance
    },
  })
  return { kernel, bridge, getCurrentInstance: () => currentInstance }
}

describe('reactive kernel nested scope stack unwinding', () => {
  it('restores current scope after outer scope is disposed inside nested scope run', () => {
    const runtime = new ReactiveEffectRuntime()
    const scopeA = runtime.scopes.create(true)
    const scopeB = runtime.scopes.create(true)

    runtime.scopes.run(scopeA, () => {
      expect(runtime.scopes.current).toBe(scopeA)
      runtime.scopes.run(scopeB, () => {
        expect(runtime.scopes.current).toBe(scopeB)
        expect(runtime.scopes.dispose(scopeA)).toBe(true)
        expect(runtime.scopes.current).toBe(scopeB)
      })
      expect(runtime.scopes.current).toBeUndefined()
    })

    expect(runtime.scopes.current).toBeUndefined()
    expect(runtime.scopes.onScopeDispose(() => {}, true)).toBe(false)
    runtime.scopes.dispose(scopeB)
  })

  it('restores current scope when middle or inner scope is disposed or throws during nested runs', () => {
    const runtime = new ReactiveEffectRuntime()
    const scopeA = runtime.scopes.create(true)
    const scopeB = runtime.scopes.create(true)
    const scopeC = runtime.scopes.create(true)

    runtime.scopes.run(scopeA, () => {
      runtime.scopes.run(scopeB, () => {
        runtime.scopes.run(scopeC, () => {
          expect(runtime.scopes.current).toBe(scopeC)
          expect(runtime.scopes.dispose(scopeB)).toBe(true)
          expect(runtime.scopes.current).toBe(scopeC)
        })
        expect(runtime.scopes.current).toBe(scopeA)
      })
      expect(runtime.scopes.current).toBe(scopeA)
    })
    expect(runtime.scopes.current).toBeUndefined()

    const scopeD = runtime.scopes.create(true)
    const scopeE = runtime.scopes.create(true)
    runtime.scopes.run(scopeD, () => {
      runtime.scopes.run(scopeE, () => {
        expect(runtime.scopes.dispose(scopeE)).toBe(true)
        expect(runtime.scopes.current).toBe(scopeD)
      })
      expect(runtime.scopes.current).toBe(scopeD)
    })
    expect(runtime.scopes.current).toBeUndefined()

    const scopeF = runtime.scopes.create(true)
    const scopeG = runtime.scopes.create(true)
    expect(() =>
      runtime.scopes.run(scopeF, () => {
        runtime.scopes.run(scopeG, () => {
          runtime.scopes.dispose(scopeF)
          throw new Error('inner boom')
        })
      }),
    ).toThrow('inner boom')
    expect(runtime.scopes.current).toBeUndefined()

    runtime.scopes.dispose(scopeA)
    runtime.scopes.dispose(scopeC)
    runtime.scopes.dispose(scopeD)
    runtime.scopes.dispose(scopeG)
  })

  it('restores current scope when a scoped effect reruns and disposes an outer active scope', () => {
    const runtime = new ReactiveEffectRuntime()
    runtime.setScheduling('sync')
    const source = createSignal(runtime, 0)
    const outerScope = runtime.scopes.create(true)
    const innerScope = runtime.scopes.create(true)
    const observed: number[] = []

    runtime.scopes.run(innerScope, () => {
      createEffect(runtime, () => {
        const value = source.get()
        observed.push(value)
        if (value === 1) {
          runtime.scopes.dispose(outerScope)
        }
      })
    })

    expect(observed).toEqual([0])
    expect(runtime.scopes.current).toBeUndefined()

    runtime.scopes.run(outerScope, () => {
      source.set(1)
      expect(runtime.scopes.current).toBeUndefined()
    })

    expect(observed).toEqual([0, 1])
    expect(runtime.scopes.current).toBeUndefined()
    runtime.scopes.dispose(innerScope)
  })

  it('guards statePopScope with expectedScopeId so a removed child cannot pop its parent', () => {
    const state = new ReactiveRuntimeState()
    const parent = state.allocateScopeId()
    const child = state.allocateScopeId()

    statePushScope(state.storage, parent)
    statePushScope(state.storage, child)
    stateRemoveScope(state.storage, child)

    expect(statePopScope(state.storage, child)).toBeUndefined()
    expect(state.currentScopeId).toBe(parent)
    expect(statePopScope(state.storage, parent)).toBe(parent)
    expect(state.currentScopeId).toBeUndefined()
  })
})

describe('vapor-bridge scope stack alignment on mid-render disposal', () => {
  it('does not pop parent scope when active child render scope is disposed mid-render', () => {
    const { kernel, bridge } = createTestBridge()
    const parent = {}
    const child = {}

    bridge.beginComponentRender(parent)
    const parentScope = kernel.__rueGetCurrentEffectScope()
    expect(typeof parentScope).toBe('number')

    bridge.beginComponentRender(child)
    const childScope = kernel.__rueGetCurrentEffectScope()
    expect(typeof childScope).toBe('number')
    expect(childScope).not.toBe(parentScope)

    bridge.disposeComponent(child)
    expect(kernel.__rueGetCurrentEffectScope()).toBe(parentScope)

    bridge.endComponentRender()
    expect(kernel.__rueGetCurrentEffectScope()).toBe(parentScope)

    bridge.endComponentRender()
    expect(kernel.__rueGetCurrentEffectScope()).toBeUndefined()

    bridge.disposeComponent(parent)
  })

  it('does not pop parent scope when child component setup or vapor scope is disposed mid-execution', () => {
    const { kernel, bridge } = createTestBridge()
    const parent = {}
    const child = {}

    bridge.beginComponentRender(child)
    const childSetupScope = kernel.__rueGetCurrentEffectScope()
    bridge.endComponentRender()
    expect(typeof childSetupScope).toBe('number')

    bridge.beginComponentRender(parent)
    const parentScope = kernel.__rueGetCurrentEffectScope()
    expect(typeof parentScope).toBe('number')

    bridge.beginComponentSetup(child)
    expect(kernel.__rueGetCurrentEffectScope()).toBe(childSetupScope)

    bridge.disposeComponent(child)
    expect(kernel.__rueGetCurrentEffectScope()).toBe(parentScope)

    bridge.endComponentSetup()
    expect(kernel.__rueGetCurrentEffectScope()).toBe(parentScope)

    bridge.endComponentRender()
    expect(kernel.__rueGetCurrentEffectScope()).toBeUndefined()

    const vaporParent = {}
    const vaporChild = {}
    const parentPushed = bridge.beginVaporScope(vaporParent)
    expect(parentPushed).toBe(true)
    const vaporParentScope = kernel.__rueGetCurrentEffectScope()
    expect(typeof vaporParentScope).toBe('number')

    const childPushed = bridge.beginVaporScope(vaporChild)
    expect(childPushed).toBe(true)
    expect(kernel.__rueGetCurrentEffectScope()).not.toBe(vaporParentScope)

    bridge.disposeVaporScope(vaporChild)
    expect(kernel.__rueGetCurrentEffectScope()).toBe(vaporParentScope)

    bridge.endVaporScope(childPushed)
    expect(kernel.__rueGetCurrentEffectScope()).toBe(vaporParentScope)

    bridge.endVaporScope(parentPushed)
    expect(kernel.__rueGetCurrentEffectScope()).toBeUndefined()

    bridge.disposeComponent(parent)
    bridge.disposeVaporScope(vaporParent)
  })

  it('unwinds cleanly when parent scope is disposed during a nested child render', () => {
    const { kernel, bridge } = createTestBridge()
    const parent = {}
    const child = {}

    bridge.beginComponentRender(parent)
    bridge.beginComponentRender(child)
    const childScope = kernel.__rueGetCurrentEffectScope()

    bridge.disposeComponent(parent)
    expect(kernel.__rueGetCurrentEffectScope()).toBe(childScope)

    bridge.endComponentRender()
    expect(kernel.__rueGetCurrentEffectScope()).toBeUndefined()

    bridge.endComponentRender()
    expect(kernel.__rueGetCurrentEffectScope()).toBeUndefined()

    bridge.disposeComponent(child)
  })
})
