import {
  getCurrentOwner,
  getOwnerParent,
  onOwnerCleanup,
  signal,
  type CompiledOwner,
  type CompiledSignalHandle as SignalHandle,
} from '../runtime-core/compiled'
import { useSetup } from '../compiler-runtime/hooks'
import { untrack, watchEffect } from '../internal-reactive'
import { getCurrentContainer } from '../runtime-context'
import {
  getCurrentSuspenseBoundary,
  RUE_SUSPENSE_BOUNDARY_KEY,
  type SuspenseBoundary,
} from '../components/suspenseContext'

const SUSPENSE_OWNER_BOUNDARIES_KEY = /* @__PURE__ */ Symbol.for(
  '@rue-js/runtime/suspense-owner-boundaries',
)
const RUE_SUSPENSE_REGISTER_DEFERRED_KEY = /* @__PURE__ */ Symbol.for(
  '@rue-js/runtime/suspense-register-deferred',
)

type DeferredSuspenseBoundary = SuspenseBoundary & {
  [RUE_SUSPENSE_REGISTER_DEFERRED_KEY]?: (thenable: PromiseLike<unknown>) => void
}

const findOwnerSuspenseBoundary = (
  owner: CompiledOwner | undefined,
): DeferredSuspenseBoundary | null => {
  const registry = (globalThis as Record<PropertyKey, unknown>)[SUSPENSE_OWNER_BOUNDARIES_KEY] as
    | Map<CompiledOwner, DeferredSuspenseBoundary>
    | undefined
  if (!registry || registry.size === 0) {
    return null
  }
  let cursor = owner
  while (cursor !== undefined) {
    const boundary = registry.get(cursor)
    if (boundary) {
      return boundary
    }
    cursor = getOwnerParent(cursor)
  }
  return null
}

/*
响应式公共出口概述
- 大部分 API 直接透传 ../runtime-core/reactive，保证 Block / Vapor 两条路径使用同一套信号实现。
- createResource 在底层 createResourceRaw 外包一层 Suspense 感知能力，读取 data 时会向最近 Suspense 边界登记 pending。
- Suspense 边界既可以来自组件渲染栈，也可以从 owner 链或当前容器 DOM 链上的隐藏字段查找。
*/

export interface ResourceFetcherInfo {
  readonly signal: AbortSignal
}

/** createResource 返回的响应式资源状态。 */
type Resource<TData = any> = {
  /** 已解析数据；读取时会把 pending promise 登记到当前 Suspense。 */
  data: SignalHandle<TData>
  /** 最近一次加载错误。 */
  error: SignalHandle<any>
  /** 当前是否处于加载中。 */
  loading: SignalHandle<boolean>
}

type BoundaryRef = SuspenseBoundary | WeakRef<SuspenseBoundary>

type SuspenseResourceState = {
  boundaries: Map<symbol, BoundaryRef>
  scheduled: Map<symbol, Promise<unknown>>
  pending: Promise<unknown> | null
  ownerBoundaryId: symbol | null
}

const toBoundaryRef = (boundary: SuspenseBoundary): BoundaryRef => {
  if (typeof WeakRef === 'function') {
    return new WeakRef(boundary)
  }
  return boundary
}

const isWeakBoundaryRef = (ref: BoundaryRef): ref is WeakRef<SuspenseBoundary> => {
  return typeof WeakRef === 'function' && ref instanceof WeakRef
}

const resolveBoundaryRef = (ref: BoundaryRef): SuspenseBoundary | undefined => {
  if (isWeakBoundaryRef(ref)) {
    return ref.deref() ?? undefined
  }
  return ref
}

const rememberBoundary = (state: SuspenseResourceState, boundary: SuspenseBoundary) => {
  state.boundaries.set(boundary.id, toBoundaryRef(boundary))
}

const forEachBoundary = (
  state: SuspenseResourceState,
  visit: (boundary: SuspenseBoundary) => void,
) => {
  for (const [id, ref] of state.boundaries) {
    const boundary = resolveBoundaryRef(ref)
    if (!boundary) {
      state.boundaries.delete(id)
      continue
    }
    visit(boundary)
  }
}

const findContainerSuspenseBoundary = (): SuspenseBoundary | null => {
  let node: any = getCurrentContainer()
  while (node) {
    const boundary = node[RUE_SUSPENSE_BOUNDARY_KEY] as SuspenseBoundary | undefined
    if (boundary) {
      return boundary
    }
    node = node.parentNode
  }

  return null
}

const registerPendingForCurrentBoundary = (state: SuspenseResourceState) => {
  if (!state.pending) {
    return false
  }

  const currentBoundary = getCurrentSuspenseBoundary()
  if (currentBoundary) {
    rememberBoundary(state, currentBoundary)
    if (state.ownerBoundaryId === currentBoundary.id) {
      currentBoundary.register(state.pending)
      return true
    }
    throw state.pending
  }

  const ownerBoundary = findOwnerSuspenseBoundary(getCurrentOwner())
  if (ownerBoundary) {
    rememberBoundary(state, ownerBoundary)
    if (state.scheduled.get(ownerBoundary.id) === state.pending) {
      return true
    }
    const pending = state.pending
    state.scheduled.set(ownerBoundary.id, pending)
    const registerDeferred = ownerBoundary[RUE_SUSPENSE_REGISTER_DEFERRED_KEY]
    if (registerDeferred) {
      registerDeferred(pending)
    } else {
      ownerBoundary.register(pending)
    }
    return true
  }

  const boundary = findContainerSuspenseBoundary()
  if (!boundary) {
    return false
  }

  rememberBoundary(state, boundary)
  if (state.scheduled.get(boundary.id) === state.pending) {
    return true
  }

  const pending = state.pending
  state.scheduled.set(boundary.id, pending)
  queueMicrotask(() => {
    if (state.pending === pending) {
      boundary.register(pending)
    }
    if (state.scheduled.get(boundary.id) === pending) {
      state.scheduled.delete(boundary.id)
    }
  })
  return true
}

const createSuspenseAwareHandle = <T>(
  handle: SignalHandle<T>,
  state: SuspenseResourceState,
): SignalHandle<T> => {
  const read = handle.get.bind(handle)
  handle.get = () => {
    if (registerPendingForCurrentBoundary(state)) {
      read()
      return undefined as T
    }
    return read()
  }
  Object.defineProperty(handle, 'value', {
    configurable: true,
    get: () => handle.get(),
    set: (value: T) => handle.set(value),
  })
  return handle
}

const createSuspenseResource = <TSrc, TData>(
  src: SignalHandle<TSrc>,
  fetcher: (src: TSrc, info?: ResourceFetcherInfo) => Promise<TData>,
): Resource<TData> => {
  const ownerBoundaryAtCreation =
    getCurrentSuspenseBoundary() ?? findOwnerSuspenseBoundary(getCurrentOwner())
  const state: SuspenseResourceState = {
    boundaries: new Map(),
    scheduled: new Map(),
    pending: null,
    ownerBoundaryId: ownerBoundaryAtCreation?.id ?? null,
  }
  const data = signal<TData | undefined>(undefined) as SignalHandle<TData>
  const error = signal<any>(undefined)
  const loading = signal(true)
  let currentSource = untrack(() => src.get())
  let version = 0
  let disposed = false
  let abortController: AbortController | undefined
  let releaseWait: (() => void) | undefined

  const abortActiveRequest = () => {
    releaseWait?.()
    releaseWait = undefined
    if (abortController) {
      abortController.abort()
      abortController = undefined
    }
  }

  onOwnerCleanup(() => {
    disposed = true
    version += 1
    abortActiveRequest()
    state.pending = null
    state.scheduled.clear()
    state.boundaries.clear()
  })

  const load = (value: TSrc) => {
    if (disposed) {
      return
    }
    abortActiveRequest()
    state.scheduled.clear()
    const currentVersion = ++version
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined
    abortController = controller
    loading.set(true)
    error.set(undefined)
    // The fetcher can ignore abort. Boundaries wait only while this request is current.
    const invalidated = new Promise<void>(resolve => {
      releaseWait = resolve
    })
    const request: Promise<void> = Promise.resolve()
      .then(() => {
        if (disposed || version !== currentVersion) {
          return undefined as unknown as TData
        }
        return controller ? fetcher(value, { signal: controller.signal }) : fetcher(value)
      })
      .then(
        result => {
          if (state.pending === trackedPending) {
            releaseWait = undefined
            state.pending = null
          }
          if (abortController === controller) {
            abortController = undefined
          }
          if (disposed || version !== currentVersion) {
            return
          }
          data.set(result)
          loading.set(false)
        },
        reason => {
          if (state.pending === trackedPending) {
            releaseWait = undefined
            state.pending = null
          }
          if (abortController === controller) {
            abortController = undefined
          }
          if (disposed || version !== currentVersion) {
            return
          }
          error.set(reason)
          loading.set(false)
        },
      )
    const trackedPending = Promise.race([request, invalidated])
    state.pending = trackedPending

    forEachBoundary(state, boundary => {
      boundary.register(trackedPending)
    })
  }

  load(currentSource)

  watchEffect(() => {
    if (disposed) {
      return
    }
    const nextSource = src.get()
    if (Object.is(nextSource, currentSource)) {
      return
    }
    currentSource = nextSource
    load(nextSource)
  })

  return {
    data: createSuspenseAwareHandle(data, state),
    error,
    loading,
  }
}

/** 创建异步资源，并自动接入当前 Suspense 边界。 */
export function createResource<TSrc, TData>(
  src: SignalHandle<TSrc>,
  fetcher: (src: TSrc, info?: ResourceFetcherInfo) => Promise<TData>,
): Resource<TData> {
  return useSetup(() => createSuspenseResource(src, fetcher)) as Resource<TData>
}
