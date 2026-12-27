import { _$compiledStateSignal, type SignalOptions } from './compiled'
import type { SignalHandle as KernelSignalHandle } from './reactive-kernel/signal'

export type SignalHandle<T> = Omit<
  KernelSignalHandle<T>,
  | 'resolvePath'
  | 'readTrackedPath'
  | 'trackPath'
  | 'mutateObservedPath'
  | 'notifyPathMutation'
  | 'triggerPath'
>

export const signal: <T>(initial: T, options?: SignalOptions<T> | null) => SignalHandle<T> =
  _$compiledStateSignal
export { signal as createSignal }

// Direct primitives. There is no default/hooks facade or runtime Hook object.
export * from './compiled'
export {
  effect as createEffect,
  getCurrentOwner as getCurrentInstance,
  onOwnerCleanup as onScopeDispose,
} from './compiled'
export {
  computed,
  computed as createComputed,
  customRef,
  ref,
  shallowRef,
  isRef,
  unref,
  toValue,
  triggerRef,
  watchEffect,
} from '../compiler-runtime/compact-reactivity'
// Public watch supports getter, ref/signal/computed, reactive objects, and multi-source arrays.
export { watch } from '../compiler-runtime/compact-reactivity'
export { useState, useEffect, useRef, useSetup } from '../compiler-runtime/hooks'
// Legacy runtime construction is removed by the entry migration task; it uses only the kernel.
export { reactiveKernel as default } from './reactive-kernel/shared'
export { EffectHandle } from './reactive-kernel/index'

import { getSharedReactiveRuntime } from './reactive-kernel/shared-runtime'
export const nextTick = <T = void>(callback?: () => T | PromiseLike<T>) =>
  callback === undefined
    ? getSharedReactiveRuntime().nextTick()
    : getSharedReactiveRuntime().nextTick(callback)
