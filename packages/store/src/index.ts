import type { CompiledSignalHandle as SignalHandle } from '@rue-js/rue/internal/reactive'
import {
  getCurrentOwner,
  onOwnerCleanup,
  createOwner,
  adoptOwner,
  runWithOwner,
  disposeOwner,
  untrack,
  isRef,
} from '@rue-js/rue/internal/reactive'
import {
  createContext,
  getCurrentAppTarget,
  provideContext,
  useContext,
} from '@rue-js/rue/internal/app'
/*
Store 架构概述
- 根实例：createStore 创建应用级 store root，并像 Router 一样按容器绑定，支持 install/useStoreRoot。
- 定义方式：defineStore 支持函数式 store 与对象配置式 store，分别适合组合逻辑与集中组织状态。
- 响应式：底层直接复用 Rue 现有 signal/computed/watchEffect，避免重复造轮子。
- 变更入口：提供 $patch/$set/$reset/$subscribe，既保留集中管理体验，也补上细粒度路径更新能力。
*/
import {
  batch,
  computed,
  type ref,
  onScopeDispose,
  signal,
  triggerRef,
  watchEffect,
} from '@rue-js/rue'

/** Store 状态树，要求顶层是可枚举的对象结构。 */
export type StateTree = Record<string, any>

/** Store 字段路径，支持单层 key、数组下标或多段路径。 */
export type StorePath = string | number | Array<string | number>

/** Store 订阅回调，接收本次变更元信息和状态快照。 */
export type StoreSubscription = (mutation: { storeId: string }, state: StateTree) => void

/** Store 插件函数，可读取 root/store/id，并返回要混入 store 的扩展属性。 */
export type StorePlugin = (context: {
  /** 当前正在安装插件的 store 实例。 */
  store: StoreInstance
  /** 当前 store 所属的根实例。 */
  root: StoreRoot
  /** 当前 store 的唯一 id。 */
  id: string
}) => void | Record<string, unknown>

/** defineStore 创建出的运行时 store 实例。 */
export type StoreInstance = {
  /** 当前 store 的唯一 id。 */
  get: () => StateTree
  getPath: (path: StorePath) => any
  set: (path: StorePath, value: unknown) => void
  update: (path: StorePath, updater: (value: any) => unknown) => void
  mutatePath: (path: StorePath, mutator: (value: any) => void) => void
  subscribe: (callback: StoreSubscription, options?: { immediate?: boolean }) => () => void
  $id: string
  /** 当前 store 的状态快照；写入使用显式路径 API。 */
  $state: StateTree
  /** 批量更新状态；对象 patch 会深度合并普通对象，函数 patch 可直接修改 state。 */
  $patch: (patch: Partial<StateTree> | ((state: StateTree) => void)) => void
  /** 按路径更新状态值，value 可传入基于旧值计算新值的函数。 */
  $set: (path: StorePath, value: unknown | ((prev: unknown) => unknown)) => void
  /** 将状态恢复到 store 创建时的初始快照。 */
  $reset: () => void
  /** 订阅状态变化，返回取消订阅函数。 */
  $subscribe: (callback: StoreSubscription, options?: { immediate?: boolean }) => () => void
  /** 停止当前 store 的订阅副作用，并从 root 中移除实例。 */
  $dispose: () => void
  /** state、getter、action 和插件扩展会挂载到实例自身。 */
  [key: string]: any
}

/** 应用级 store 根实例，负责持有所有 store 和插件。 */
export type StoreRoot = {
  /** Rue 插件安装入口，会把 root 绑定到当前容器。 */
  install: (app: unknown, options: unknown[]) => void
  /** 注册 store 插件，并立即应用到已创建的 store。 */
  use: (plugin: StorePlugin) => StoreRoot
  /** 释放 root 下所有 store，并清理活动 root 引用。 */
  dispose: () => void
  /** 已创建的 store 实例表，key 为 store id。 */
  _s: Map<string, StoreInstance>
  /** 已注册的 store 插件列表。 */
  _p: StorePlugin[]
}

/** 对象配置式 defineStore 的配置。 */
export type DefineStoreOptions = {
  /** 创建初始状态；每个 store 实例只在创建时调用一次。 */
  state?: () => StateTree
  /** 派生状态表，函数接收 Store，可用 getPath 精确追踪依赖。 */
  getters?: Record<string, (store: StoreInstance) => unknown>
  /** 动作方法表，调用时会绑定 store 作为 this。 */
  actions?: Record<string, (...args: any[]) => unknown>
}

/** URL query 写入历史记录的方式。 */
export type QueryHistoryMode = 'replace' | 'push'

/** URL query 写入限流策略。 */
export type QueryRateLimitMode = 'debounce' | 'throttle'

/** URL query 写入限流配置。 */
export type QueryRateLimit = {
  /** debounce 表示等待静默窗口，throttle 表示按固定间隔最多写入一次。 */
  mode: QueryRateLimitMode
  /** 限流等待时间，单位毫秒。 */
  wait: number
}

/** URL query 字符串与 store 状态值之间的双向解析器。 */
export type QueryParser<T> = {
  /** 从 URLSearchParams 的字符串值解析为状态值。 */
  parse: (value: string | null) => T | null | undefined
  /** 将状态值序列化为 URL query 字符串；null/undefined 表示删除该参数。 */
  serialize: (value: T) => string | null | undefined
  /** 自定义相等判断，用于避免重复写入 URL 或状态。 */
  equals?: (left: T, right: T) => boolean
  /** query 缺失或解析失败时使用的默认值。 */
  defaultValue?: T
  /** 基于当前 parser 派生带默认值的新 parser。 */
  withDefault: (defaultValue: T) => QueryParser<T>
}

/** 单个 query 字段的同步配置。 */
export type QueryFieldConfig<T = unknown> =
  | QueryParser<T>
  | {
      /** 映射到 store.$state 的字段路径，默认使用 query key。 */
      path?: StorePath
      /** 该字段使用的 query parser，默认 parseAsString。 */
      parser?: QueryParser<T>
      /** 该字段的历史记录写入方式。 */
      history?: QueryHistoryMode
      /** 值等于 parser.defaultValue 时是否仍写入 URL。 */
      writeDefault?: boolean
      /** 该字段的 URL 写入限流配置。 */
      limitUrlUpdates?: QueryRateLimit
    }

/** 单个 store 的 query 同步字段表，key 即 URL query 参数名。 */
export type QuerySyncStoreConfig = Record<string, QueryFieldConfig<any>>

/** createQuerySync 的插件配置。 */
export type QuerySyncPluginOptions = {
  /** 默认历史记录写入方式，未指定时使用 replace。 */
  history?: QueryHistoryMode
  /** 全局默认是否写入默认值。 */
  writeDefaults?: boolean
  /** 全局默认 URL 写入限流配置。 */
  limitUrlUpdates?: QueryRateLimit
  /** 按 store id 配置需要同步到 URL query 的字段。 */
  stores: Record<string, QuerySyncStoreConfig>
}

/** Rue ref-like 值，用于统一函数式 store 中的 ref/computed 读取。 */
type RefLike<T = unknown> = { value: T }

/** Store 状态字段访问器，读写会代理到真实响应式来源。 */
type StateAccessor = {
  get: () => unknown
  set?: (value: unknown) => void
}

/** 函数式 store 的工厂函数。 */
type SetupStoreFactory = () => Record<string, unknown>

/** 兼容 Rue computed/ref 的只读读取结构。 */
type GetterLike<T = unknown> = { get?: () => T; value?: T }

/** watchEffect 返回的可释放副作用句柄。 */
type EffectHandle = { dispose: () => void }

/** 规范化后的多段 store 路径。 */
type NormalizedStorePath = Array<string | number>

/** 创建 query parser 时的原始定义。 */
type QueryParserDefinition<T> = {
  parse: (value: string | null) => T | null | undefined
  serialize: (value: T) => string | null | undefined
  equals?: (left: T, right: T) => boolean
  defaultValue?: T
}

/** 单个 query 字段的限流调度状态。 */
type QueryFieldScheduleState = {
  dueAt: number | null
  lastFlushedAt: number
}

/** 编译后的 query 字段配置，填充了默认值并规范化 path。 */
type CompiledQueryField = {
  queryKey: string
  path: NormalizedStorePath
  parser: QueryParser<any>
  history: QueryHistoryMode
  writeDefault: boolean
  limitUrlUpdates: QueryRateLimit | null
}

/** 单个 store 与 URL query 同步插件之间的运行时绑定。 */
type QueryStoreBinding = {
  store: StoreInstance
  fields: CompiledQueryField[]
  lastSerializedByKey: Map<string, string | null>
  observedSerializedByKey: Map<string, string | null>
  scheduleStateByKey: Map<string, QueryFieldScheduleState>
}

// 按 Rue 渲染容器及 SSR 渲染上下文隔离 store root，保证多应用与并发 SSR 不会互相串用状态。
const storeOwners = new WeakMap<StoreRoot, ReturnType<typeof createOwner>>()
const pendingSetups = new WeakMap<StoreRoot, Set<string>>()
const pluginProgress = new WeakMap<StoreInstance, { next: number; running: boolean }>()
const instanceOwners = new WeakMap<StoreInstance, ReturnType<typeof createOwner>>()
const __storeRootByContainer = new WeakMap<object, StoreRoot>()
// 显式 root 调用栈：在 setup、action、getter 与插件执行期间优先解析当前 store 所属 root。
const storeRootStack: StoreRoot[] = []
// 组件树级 StoreRootContext，与 appTarget 协同隔离多应用和并发 SSR。
const StoreRootContext = createContext<StoreRoot | null>(null)
// 进程级活动 root：非 SSR 且没有当前容器/owner 时，useStoreRoot 会回退到最近 install 的 root。
let __activeStoreRoot: StoreRoot | null = null

const withStoreRoot = <T>(root: StoreRoot, fn: () => T): T => {
  storeRootStack.push(root)
  try {
    return fn()
  } finally {
    storeRootStack.pop()
  }
}

// Node 可为每条 action 调用链保存 root，浏览器沿用同步作用域。
const AsyncLocalStorage =
  globalThis.process?.getBuiltinModule?.('node:async_hooks')?.AsyncLocalStorage
const actionRoots = AsyncLocalStorage ? new AsyncLocalStorage<StoreRoot>() : undefined

const withActionRoot = <T>(root: StoreRoot, fn: () => T): T =>
  withStoreRoot(root, () => (actionRoots ? actionRoots.run(root, fn) : fn()))

const isServerRendering = () => {
  const count = (globalThis as Record<string, unknown>).__rue_is_server_rendering__
  return typeof count === 'number' ? count > 0 : Boolean(count)
}

const isObjectLike = (value: unknown): value is Record<PropertyKey, unknown> =>
  (typeof value === 'object' || typeof value === 'function') && value != null

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  // 只把普通对象作为可递归 patch/clone 的状态结构；类实例等对象按引用保留。
  if (!isObjectLike(value) || Array.isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const getPropertyDescriptor = (value: object, key: PropertyKey): PropertyDescriptor | undefined => {
  // setup store 需要识别 ref.value 是否可写；descriptor 可能定义在原型链上。
  let current: object | null = value
  while (current) {
    const descriptor = Object.getOwnPropertyDescriptor(current, key)
    if (descriptor) {
      return descriptor
    }
    current = Object.getPrototypeOf(current)
  }
  return undefined
}

const isSignalHandleLike = (value: unknown): value is SignalHandle<unknown> =>
  isObjectLike(value) &&
  typeof (value as SignalHandle<unknown>).get === 'function' &&
  typeof (value as SignalHandle<unknown>).peek === 'function'

const isRefLike = (value: unknown): value is RefLike => {
  if (!isObjectLike(value)) {
    return false
  }
  if (isRef(value)) {
    return true
  }
  if (isSignalHandleLike(value)) {
    return true
  }
  const descriptor = getPropertyDescriptor(value as object, 'value')
  return !!descriptor && typeof descriptor.get === 'function'
}

const readReactiveValue = <T>(value: GetterLike<T>): T =>
  // Rue computed 暴露 get()，ref 暴露 value；统一入口方便 storeToRefs/setup store 复用。
  typeof value.get === 'function' ? value.get() : (value.value as T)

const isWritableRefLike = (value: RefLike | SignalHandle<unknown>): boolean => {
  if (isObjectLike(value) && (value as { __isReadonly__?: boolean }).__isReadonly__ === true) {
    return false
  }
  const descriptor = getPropertyDescriptor(value as object, 'value')
  if (descriptor) {
    // computed 通常只有 getter，ref/signal 则有 setter 或 writable descriptor。
    return typeof descriptor.set === 'function' || descriptor.writable === true
  }
  return typeof (value as SignalHandle<unknown>).set === 'function'
}

const asWritableSource = (value: RefLike): SignalHandle<unknown> => {
  if (isSignalHandleLike(value) && typeof (value as SignalHandle<unknown>).set === 'function') {
    return value as SignalHandle<unknown>
  }
  return {
    get: () => readReactiveValue(value),
    peek: () => untrack(() => readReactiveValue(value)),
    set: (next: unknown) => {
      value.value = next
    },
    trigger: () => {
      triggerRef(value as unknown as Parameters<typeof triggerRef>[0])
    },
  } as SignalHandle<unknown>
}

const createQueryParser = <T>(definition: QueryParserDefinition<T>): QueryParser<T> => {
  // parser 是不可变风格的轻量对象；withDefault 会派生新 parser，避免修改原定义。
  const parser = {
    parse: definition.parse,
    serialize: definition.serialize,
    equals: definition.equals,
    defaultValue: definition.defaultValue,
    withDefault(defaultValue: T) {
      return createQueryParser({
        ...definition,
        defaultValue,
      })
    },
  } satisfies QueryParser<T>

  return parser
}

/** 创建自定义 URL query parser。 */
export const createParser = createQueryParser

/** 创建 debounce 风格的 URL query 写入限流配置。 */
export const debounce = (wait: number): QueryRateLimit => ({
  mode: 'debounce',
  wait,
})

/** 创建 throttle 风格的 URL query 写入限流配置。 */
export const throttle = (wait: number): QueryRateLimit => ({
  mode: 'throttle',
  wait,
})

/** 字符串 query parser，保留 URL 中的原始字符串值。 */
export const parseAsString = createQueryParser<string>({
  parse: value => (value == null ? null : String(value)),
  serialize: value => String(value),
})

/** 整数 query parser，只接受完整的十进制整数字符串。 */
export const parseAsInteger = createQueryParser<number>({
  parse: value => {
    if (value == null || !/^-?\d+$/.test(value)) {
      return null
    }
    const next = Number.parseInt(value, 10)
    return Number.isFinite(next) ? next : null
  },
  serialize: value => {
    if (!Number.isFinite(value)) {
      return null
    }
    const integer = Math.trunc(value)
    // 从 1e21 起，Number 的字符串表示会使用解析器不接受的指数形式。
    return Math.abs(integer) >= 1e21 ? BigInt(integer).toString() : String(integer)
  },
})

/** 浮点数 query parser，接受能被 Number 正常解析的有限数字。 */
export const parseAsFloat = createQueryParser<number>({
  parse: value => {
    if (value == null || value.trim() === '') {
      return null
    }
    const next = Number(value)
    return Number.isFinite(next) ? next : null
  },
  serialize: value => (Number.isFinite(value) ? String(value) : null),
})

/** 布尔 query parser，支持 1/0、true/false、yes/no。 */
export const parseAsBoolean = createQueryParser<boolean>({
  parse: value => {
    if (value == null) {
      return null
    }
    const normalized = value.trim().toLowerCase()
    if (normalized === '1' || normalized === 'true' || normalized === 'yes') {
      return true
    }
    if (normalized === '0' || normalized === 'false' || normalized === 'no') {
      return false
    }
    return null
  },
  serialize: value => (value ? '1' : '0'),
  equals: (left, right) => left === right,
})

/** JSON query parser，适合数组或对象等结构化 query 值。 */
export const parseAsJson = <T>() =>
  createQueryParser<T>({
    parse: value => {
      if (value == null) {
        return null
      }

      try {
        return JSON.parse(value) as T
      } catch {
        return null
      }
    },
    serialize: value => {
      try {
        return JSON.stringify(value)
      } catch {
        return null
      }
    },
  })

const isCloneableClassInstance = (value: object): boolean => {
  if (isRef(value) || isSignalHandleLike(value)) {
    return false
  }
  return Object.prototype.toString.call(value) === '[object Object]'
}

const cloneValue = <T>(value: T, seen = new WeakMap<object, unknown>()): T => {
  // 深拷贝用于初始状态快照、订阅快照和 patch 隔离，避免外部引用反向修改 store。
  if (typeof value !== 'object' || value === null) {
    return value
  }

  if (seen.has(value)) {
    // 支持循环引用，保证 clone 过程不会无限递归。
    return seen.get(value) as T
  }

  if (Array.isArray(value)) {
    const next: unknown[] = []
    next.length = value.length
    seen.set(value, next)
    for (let index = 0; index < next.length; index++) {
      if (Object.prototype.hasOwnProperty.call(value, index)) {
        next[index] = cloneValue(value[index], seen)
      }
    }
    return next as T
  }

  if (value instanceof Date) {
    const next = new Date(value.getTime())
    seen.set(value, next)
    return next as T
  }

  if (value instanceof RegExp) {
    const next = new RegExp(value.source, value.flags)
    next.lastIndex = value.lastIndex
    seen.set(value, next)
    return next as T
  }

  if (value instanceof Set) {
    const next = new Set<unknown>()
    seen.set(value, next)
    value.forEach(item => {
      next.add(cloneValue(item, seen))
    })
    return next as T
  }

  if (value instanceof Map) {
    const next = new Map<unknown, unknown>()
    seen.set(value, next)
    value.forEach((entryValue, entryKey) => {
      next.set(cloneValue(entryKey, seen), cloneValue(entryValue, seen))
    })
    return next as T
  }

  if (typeof URL !== 'undefined' && value instanceof URL) {
    const next = new URL(value.href)
    seen.set(value, next)
    return next as T
  }

  if (typeof URLSearchParams !== 'undefined' && value instanceof URLSearchParams) {
    const next = new URLSearchParams(value.toString())
    seen.set(value, next)
    return next as T
  }

  if (
    value instanceof ArrayBuffer ||
    (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer)
  ) {
    const next = value.slice(0)
    seen.set(value, next)
    return next as T
  }

  if (ArrayBuffer.isView(value)) {
    const buffer = cloneValue(value.buffer, seen)
    if (value instanceof DataView) {
      const next = new DataView(buffer, value.byteOffset, value.byteLength)
      seen.set(value, next)
      return next as T
    }
    const TypedArrayCtor = value.constructor as new (
      buf: ArrayBufferLike,
      offset: number,
      length: number,
    ) => unknown
    const next = new TypedArrayCtor(
      buffer,
      value.byteOffset,
      (value as unknown as { length: number }).length,
    )
    seen.set(value, next)
    return next as T
  }

  if (!isPlainObject(value) && !isCloneableClassInstance(value)) {
    // 宿主对象、带内部槽位的对象或响应式句柄按引用保留。
    return value
  }

  const next = Object.create(Object.getPrototypeOf(value)) as Record<string, unknown>
  seen.set(value, next)
  Object.keys(value).forEach(key => {
    Object.defineProperty(next, key, {
      enumerable: true,
      configurable: true,
      writable: true,
      value: cloneValue((value as Record<string, unknown>)[key], seen),
    })
  })
  return next as T
}

const shallowCopyContainer = (value: unknown, nextKey: string | number): any => {
  if (Array.isArray(value)) {
    return value.slice()
  }
  if (isPlainObject(value)) {
    const copy = Object.create(Object.getPrototypeOf(value)) as Record<string, unknown>
    Object.keys(value).forEach(key => {
      copy[key] = value[key]
    })
    return copy
  }
  if (isObjectLike(value)) {
    // 类实例等非普通对象保留原实例，配合 source.trigger 触发响应式通知。
    return value
  }
  return typeof nextKey === 'number' ? [] : {}
}

const readPath = (value: any, keys: Array<string | number>): any =>
  keys.reduce((current, key) => current?.[key], value)
const writePath = (
  source: SignalHandle<any>,
  keys: Array<string | number>,
  value: unknown,
  beforePublish?: (next: StateTree) => void,
): void => {
  if (!keys.length) {
    source.set(value)
    return
  }
  const prevRoot = source.peek()
  const root = shallowCopyContainer(prevRoot, keys[0]!)
  let current = root
  for (let index = 0; index < keys.length - 1; index++) {
    const key = keys[index]!
    const nextKey = keys[index + 1]!
    const nextChild = shallowCopyContainer(current[key], nextKey)
    current[key] = nextChild
    current = nextChild
  }
  current[keys[keys.length - 1]!] = value
  beforePublish?.(root)
  source.set(root)
  if (Object.is(prevRoot, root) && typeof source.trigger === 'function') {
    source.trigger()
  }
}

const normalizePath = (path: StorePath): Array<string | number> =>
  // 单个 key 统一包装成数组，后续读写逻辑只处理多段路径。
  Array.isArray(path) ? path.slice() : [path]

const normalizeQueryRateLimit = (value?: QueryRateLimit | null) => {
  // 非正数等待时间等同于不启用限流，避免创建无意义的 timer。
  if (!value) {
    return null
  }

  const wait = Number.isFinite(value.wait) ? Math.max(0, Math.trunc(value.wait)) : 0
  if (wait <= 0) {
    return null
  }

  return {
    mode: value.mode,
    wait,
  } satisfies QueryRateLimit
}

const isQueryParser = (value: unknown): value is QueryParser<any> =>
  isObjectLike(value) &&
  typeof (value as QueryParser<any>).parse === 'function' &&
  typeof (value as QueryParser<any>).serialize === 'function' &&
  typeof (value as QueryParser<any>).withDefault === 'function'

const safelySerializeQueryValue = (parser: QueryParser<any>, value: unknown) => {
  // parser 由用户提供，序列化失败时按无法写入处理，避免打断状态更新。
  try {
    const serialized = parser.serialize(value)
    return serialized == null ? null : String(serialized)
  } catch {
    return null
  }
}

const areQueryValuesEqual = (parser: QueryParser<any>, left: unknown, right: unknown): boolean => {
  // 优先使用严格相等，其次使用 parser 自带 equals，最后退化为序列化结果比较。
  if (left === right) {
    return true
  }

  if (typeof parser.equals === 'function') {
    try {
      return parser.equals(left, right)
    } catch {
      return false
    }
  }

  return safelySerializeQueryValue(parser, left) === safelySerializeQueryValue(parser, right)
}

const getQueryDefaultValue = (parser: QueryParser<any>) => {
  if (parser.defaultValue === undefined) {
    return undefined
  }
  // 默认值会写进 store 状态，因此返回副本，避免共享引用被后续修改。
  return cloneValue(parser.defaultValue)
}

const readQueryValue = (parser: QueryParser<any>, rawValue: string | null) => {
  // query 缺失、解析失败或 parser 返回空值时，统一尝试使用 parser 默认值。
  if (rawValue == null) {
    const fallback = getQueryDefaultValue(parser)
    return fallback === undefined ? { hasValue: false } : { hasValue: true, value: fallback }
  }

  try {
    const parsed = parser.parse(rawValue)
    if (parsed !== undefined && parsed !== null) {
      return { hasValue: true, value: parsed }
    }
  } catch {}

  const fallback = getQueryDefaultValue(parser)
  return fallback === undefined ? { hasValue: false } : { hasValue: true, value: fallback }
}

const resolveQueryFieldSerializedValue = (field: CompiledQueryField, value: unknown) => {
  // 默认值不写入 URL 是常见 query 状态约定，除非字段显式开启 writeDefault。
  if (!field.writeDefault && field.parser.defaultValue !== undefined) {
    if (areQueryValuesEqual(field.parser, value, field.parser.defaultValue)) {
      return null
    }
  }

  return safelySerializeQueryValue(field.parser, value)
}

const compileQuerySyncFields = (
  config: QuerySyncStoreConfig,
  defaults: QuerySyncPluginOptions,
): CompiledQueryField[] => {
  // 把简写 parser 和完整字段配置统一编译成运行时结构，后续同步逻辑无需分支。
  return Object.keys(config).map(queryKey => {
    const rawField = config[queryKey]
    const normalized = isQueryParser(rawField) ? { parser: rawField } : rawField
    const parser = normalized.parser || parseAsString

    return {
      queryKey,
      path: normalizePath(normalized.path ?? queryKey),
      parser,
      history: normalized.history || defaults.history || 'replace',
      writeDefault: normalized.writeDefault ?? defaults.writeDefaults ?? false,
      limitUrlUpdates: normalizeQueryRateLimit(
        normalized.limitUrlUpdates ?? defaults.limitUrlUpdates ?? null,
      ),
    }
  })
}

const computeQueryFieldDueAt = (
  field: CompiledQueryField,
  scheduleState: QueryFieldScheduleState,
  now: number,
) => {
  // debounce 每次推迟到最新变更后；throttle 在窗口内复用下一次允许写入的时间点。
  const rateLimit = field.limitUrlUpdates
  if (!rateLimit) {
    return now
  }

  if (rateLimit.mode === 'debounce') {
    return now + rateLimit.wait
  }

  if (scheduleState.lastFlushedAt <= 0 || now - scheduleState.lastFlushedAt >= rateLimit.wait) {
    return now
  }

  return scheduleState.lastFlushedAt + rateLimit.wait
}

/** Query 同步插件：
 * - stores：按 store id 声明需要映射到 URL query 的字段集合。
 * - query key：配置对象的键名即最终写入 URL 的参数名。
 * - path：默认与 query key 同名；若 store 字段名不同，可显式指定 path。
 * - parser：借鉴 nuqs 的 parser 思路，负责字符串与状态值之间的双向转换。
 * - history：默认 replace；需要保留后退栈时可切到 push。
 * - limitUrlUpdates：借鉴 nuqs，支持 debounce/throttle 控制 URL 写入频率，不影响本地 state 的即时更新。
 */
export const createQuerySync = (options: QuerySyncPluginOptions): StorePlugin => {
  // 插件实例内维护所有已绑定 store，多个 store 可以共同参与同一份 URL query。
  const activeBindings = new Map<StoreInstance, QueryStoreBinding>()
  // globalThis 可能运行在 SSR/测试环境，所有浏览器能力都要延迟检测。
  const browser = globalThis as typeof globalThis & {
    addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void
    removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void
    location?: Location
    history?: History
  }
  let listening = false
  let flushQueued = false
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  let flushTimerDueAt: number | null = null

  const canUseBrowser = () =>
    // SSR 环境没有 location/history 或事件监听能力时，插件保持静默。
    !!browser.location &&
    !!browser.history &&
    typeof URLSearchParams !== 'undefined' &&
    typeof browser.addEventListener === 'function' &&
    typeof browser.removeEventListener === 'function'

  const readCurrentUrl = () => {
    // 每次读 URL 都重新创建 URL 对象，避免复用旧对象造成 search/hash 不一致。
    if (!browser.location) {
      return null
    }
    return new URL(browser.location.href)
  }

  const buildRelativeUrl = (url: URL) => `${url.pathname}${url.search}${url.hash}`

  const clearScheduledFlush = () => {
    // 统一清理 timer 和记录的 dueAt，防止 dispose/popstate 后还有旧任务写 URL。
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    flushTimerDueAt = null
  }

  const queueImmediateFlush = () => {
    // 同一 tick 内的多次 store 变更合并成一次 URL 写入。
    if (flushQueued) {
      return
    }
    flushQueued = true
    queueMicrotask(() => {
      flushQueued = false
      flushBindingsToUrl()
    })
  }

  const resetPendingWrites = (binding: QueryStoreBinding) => {
    // popstate 或 dispose 时丢弃尚未 flush 的本地写入计划。
    binding.scheduleStateByKey.forEach(scheduleState => {
      scheduleState.dueAt = null
    })
  }

  const applyLocationToStore = (binding: QueryStoreBinding) => {
    // URL -> store：读取当前 query，先刷新各字段基线再批量写入 store，避免吞掉同 tick 内的用户改动。
    const currentUrl = readCurrentUrl()
    if (!currentUrl) {
      return
    }

    const params = new URLSearchParams(currentUrl.search)
    const updates: Array<{ path: NormalizedStorePath; value: unknown }> = []

    binding.fields.forEach(field => {
      const scheduleState = binding.scheduleStateByKey.get(field.queryKey)
      if (scheduleState) {
        scheduleState.dueAt = null
      }

      const currentValue = binding.store.getPath(field.path)
      const next = readQueryValue(field.parser, params.get(field.queryKey))
      if (!next.hasValue) {
        // 没有 query 值且 parser 没有默认值时，保留 store 当前值作为基线。
        const serialized = resolveQueryFieldSerializedValue(field, currentValue)
        binding.lastSerializedByKey.set(field.queryKey, serialized)
        binding.observedSerializedByKey.set(field.queryKey, serialized)
        return
      }

      if (areQueryValuesEqual(field.parser, currentValue, next.value)) {
        // 状态已与 URL 一致，只刷新序列化记录，避免后续误判为脏字段。
        const serialized = resolveQueryFieldSerializedValue(field, currentValue)
        binding.lastSerializedByKey.set(field.queryKey, serialized)
        binding.observedSerializedByKey.set(field.queryKey, serialized)
        return
      }

      updates.push({
        path: field.path,
        value: cloneValue(next.value),
      })
      const serialized = resolveQueryFieldSerializedValue(field, next.value)
      binding.lastSerializedByKey.set(field.queryKey, serialized)
      binding.observedSerializedByKey.set(field.queryKey, serialized)
    })

    if (updates.length === 0) {
      return
    }

    batch(() => {
      updates.forEach(update => binding.store.set(update.path, update.value))
    })
  }

  const getNextFlushDueAt = () => {
    // 查找所有绑定中最早需要写入 URL 的字段，用于安排单个共享 timer。
    let nextDueAt: number | null = null

    activeBindings.forEach(binding => {
      binding.fields.forEach(field => {
        const scheduleState = binding.scheduleStateByKey.get(field.queryKey)
        if (!scheduleState || scheduleState.dueAt == null) {
          return
        }

        const nextValue = binding.store.getPath(field.path)
        const nextSerialized = resolveQueryFieldSerializedValue(field, nextValue)
        const committed = binding.lastSerializedByKey.get(field.queryKey) ?? null
        if (nextSerialized === committed) {
          // 字段又变回已提交值时，取消该字段的待写入计划。
          scheduleState.dueAt = null
          return
        }

        nextDueAt =
          nextDueAt == null ? scheduleState.dueAt : Math.min(nextDueAt, scheduleState.dueAt)
      })
    })

    return nextDueAt
  }

  const scheduleFlush = () => {
    // 根据限流结果决定立即微任务写入，还是用 timer 延后写入。
    if (!canUseBrowser()) {
      return
    }

    const nextDueAt = getNextFlushDueAt()
    if (nextDueAt == null) {
      clearScheduledFlush()
      return
    }

    const now = Date.now()
    if (nextDueAt <= now) {
      clearScheduledFlush()
      queueImmediateFlush()
      return
    }

    if (flushTimer && flushTimerDueAt === nextDueAt) {
      return
    }

    clearScheduledFlush()
    flushTimerDueAt = nextDueAt
    flushTimer = setTimeout(
      () => {
        flushTimer = null
        flushTimerDueAt = null
        flushBindingsToUrl()
      },
      Math.max(0, nextDueAt - now),
    )
  }

  const flushBindingsToUrl = () => {
    // store -> URL：收集所有到期的脏字段，一次性写回当前地址栏。
    clearScheduledFlush()
    const currentUrl = readCurrentUrl()
    if (!currentUrl || !browser.history) {
      return
    }

    const params = new URLSearchParams(currentUrl.search)
    let shouldPush = false
    let changed = false
    const now = Date.now()

    activeBindings.forEach(binding => {
      binding.fields.forEach(field => {
        const scheduleState = binding.scheduleStateByKey.get(field.queryKey)
        if (!scheduleState) {
          return
        }

        const nextValue = binding.store.getPath(field.path)
        const nextSerialized = resolveQueryFieldSerializedValue(field, nextValue)
        const previousSerialized = binding.lastSerializedByKey.get(field.queryKey) ?? null
        if (nextSerialized === previousSerialized) {
          scheduleState.dueAt = null
          binding.observedSerializedByKey.set(field.queryKey, nextSerialized)
          return
        }

        if (scheduleState.dueAt != null && scheduleState.dueAt > now) {
          // 字段仍在 debounce/throttle 等待窗口内，留给下一轮 flush。
          return
        }

        const currentSerialized = params.get(field.queryKey)

        if (nextSerialized === null) {
          if (currentSerialized !== null) {
            params.delete(field.queryKey)
            changed = true
          }
        } else if (currentSerialized !== nextSerialized) {
          params.set(field.queryKey, nextSerialized)
          changed = true
        }

        if (previousSerialized !== nextSerialized && field.history === 'push') {
          // 只要本轮任一字段要求 push，就保留浏览器后退栈。
          shouldPush = true
        }

        binding.lastSerializedByKey.set(field.queryKey, nextSerialized)
        binding.observedSerializedByKey.set(field.queryKey, nextSerialized)
        scheduleState.dueAt = null
        scheduleState.lastFlushedAt = now
      })
    })

    if (changed) {
      const from = buildRelativeUrl(currentUrl)
      currentUrl.search = params.toString() ? `?${params.toString()}` : ''
      const nextHref = buildRelativeUrl(currentUrl)

      // replace 是默认策略，避免高频状态变更污染历史栈；push 由字段显式要求。
      if (shouldPush) {
        browser.history.pushState(browser.history.state, '', nextHref)
      } else {
        browser.history.replaceState(browser.history.state, '', nextHref)
      }
      if (
        typeof browser.CustomEvent === 'function' &&
        typeof browser.dispatchEvent === 'function'
      ) {
        browser.dispatchEvent(
          new browser.CustomEvent('rue:history-change', {
            detail: {
              source: 'querySync',
              method: shouldPush ? 'push' : 'replace',
              from,
              to: nextHref,
            },
          }),
        )
      }
    }

    scheduleFlush()
  }

  const handlePopState = (event: Event) => {
    // 查询写入只通知历史实现，回灌会覆盖本应用或其他应用仍在防抖的值。
    if (
      event.type === 'rue:history-change' &&
      (event as CustomEvent).detail?.source === 'querySync'
    )
      return
    // 浏览器前进/后退时，以 URL 为准回灌所有绑定 store。
    clearScheduledFlush()
    activeBindings.forEach(binding => {
      resetPendingWrites(binding)
      applyLocationToStore(binding)
    })
  }

  const ensureListener = () => {
    // 同时监听浏览器回退和 Router 的程序化 History API 导航。
    if (!canUseBrowser() || listening) {
      return
    }
    browser.addEventListener?.('popstate', handlePopState)
    browser.addEventListener?.('rue:history-change', handlePopState)
    listening = true
  }

  const cleanupListener = () => {
    // 所有绑定都释放后移除全局监听和 timer。
    if (!listening || activeBindings.size > 0) {
      return
    }
    browser.removeEventListener?.('popstate', handlePopState)
    browser.removeEventListener?.('rue:history-change', handlePopState)
    listening = false
    clearScheduledFlush()
  }

  return ({ store, id }) => {
    // 插件按 store id 选择配置；未配置的 store 不做任何扩展。
    const config = options.stores[id]
    if (!config) {
      return undefined
    }

    const fields = compileQuerySyncFields(config, options)
    if (fields.length === 0) {
      return undefined
    }

    const binding: QueryStoreBinding = {
      store,
      fields,
      lastSerializedByKey: new Map(),
      observedSerializedByKey: new Map(),
      scheduleStateByKey: new Map(),
    }

    fields.forEach(field => {
      // 每个 query key 独立维护限流窗口和上次 flush 时间。
      binding.scheduleStateByKey.set(field.queryKey, {
        dueAt: null,
        lastFlushedAt: 0,
      })
    })

    activeBindings.set(store, binding)
    onScopeDispose(() => {
      activeBindings.delete(store)
      resetPendingWrites(binding)
      if (activeBindings.size === 0) cleanupListener()
      else scheduleFlush()
    })
    ensureListener()

    // 插件安装时先用当前 URL 初始化 store，再建立订阅基线。
    applyLocationToStore(binding)

    fields.forEach(field => {
      const serialized = resolveQueryFieldSerializedValue(field, store.getPath(field.path))
      binding.lastSerializedByKey.set(field.queryKey, serialized)
      binding.observedSerializedByKey.set(field.queryKey, serialized)
    })

    store.subscribe(() => {
      const now = Date.now()
      let sawDirtyField = false

      binding.fields.forEach(field => {
        // 订阅触发时按字段比较当前序列化值与观测值/已提交值，仅跳过未改动的字段。
        const nextSerialized = resolveQueryFieldSerializedValue(field, store.getPath(field.path))
        const observed = binding.observedSerializedByKey.get(field.queryKey) ?? null
        const committed = binding.lastSerializedByKey.get(field.queryKey) ?? null
        const scheduleState = binding.scheduleStateByKey.get(field.queryKey)!
        if (observed === nextSerialized) {
          if (committed === nextSerialized) {
            scheduleState.dueAt = null
          }
          return
        }

        binding.observedSerializedByKey.set(field.queryKey, nextSerialized)

        if (committed === nextSerialized) {
          scheduleState.dueAt = null
          return
        }

        scheduleState.dueAt = computeQueryFieldDueAt(field, scheduleState, now)
        sawDirtyField = true
      })

      if (!sawDirtyField) {
        return
      }

      scheduleFlush()
    })
  }
}

const applyStorePlugin = (
  root: StoreRoot,
  store: StoreInstance,
  id: string,
  plugin: StorePlugin,
) => {
  // 插件可以返回属性描述符对象；这里按 descriptor 原样混入，保留 getter/setter。
  const owner = instanceOwners.get(store)
  if (owner === undefined) return
  const extension = runWithOwner(owner, () =>
    withStoreRoot(root, () => plugin({ store, root, id })),
  )
  if (!isObjectLike(extension)) {
    return
  }

  Reflect.ownKeys(extension).forEach(key => {
    const descriptor = Object.getOwnPropertyDescriptor(extension, key)
    if (!descriptor) {
      return
    }
    const previous = Object.getOwnPropertyDescriptor(store, key)
    Object.defineProperty(store, key, {
      ...descriptor,
      configurable: true,
    })
    // 只释放插件替换的字段计算值，普通状态删除后恢复仍沿用原引用。
    if (
      typeof key === 'string' &&
      (!previous ||
        previous.get !== descriptor.get ||
        previous.set !== descriptor.set ||
        !Object.is(previous.value, descriptor.value))
    ) {
      const fields = fieldRefs.get(store)
      const field = fields?.get(key)
      fields?.delete(key)
      field?.dispose()
    }
  })
}

// 插件可在执行中继续注册插件。由当前循环在扩展字段安装后按登记顺序补齐。
const installStorePlugins = (root: StoreRoot, store: StoreInstance, id: string) => {
  const progress = pluginProgress.get(store)
  if (!progress || progress.running) return
  progress.running = true
  try {
    while (progress.next < root._p.length && root._s.get(id) === store) {
      applyStorePlugin(root, store, id, root._p[progress.next++]!)
    }
  } finally {
    progress.running = false
  }
}

/** 把 store root 绑定到当前 Rue 渲染容器与 StoreRootContext；非 SSR 独立调用时设为活动 root。 */
export const attachStoreRoot = (root: StoreRoot) => {
  const container = getCurrentAppTarget()
  const owner = getCurrentOwner()
  if (owner) {
    provideContext(StoreRootContext, () => root)
  }
  if (container) {
    // 容器/SSR 目标绑定让同一页面上的多个 Rue 应用及并发 SSR 请求拥有独立 store root。
    __storeRootByContainer.set(container, root)
    if (owner) {
      onOwnerCleanup(() => {
        if (__storeRootByContainer.get(container) === root) {
          __storeRootByContainer.delete(container)
        }
      })
    }
  } else if (!owner && !isServerRendering()) {
    __activeStoreRoot = root
  }
}

const resolveCurrentStoreRoot = (): StoreRoot | null => {
  if (storeRootStack.length > 0) {
    return storeRootStack[storeRootStack.length - 1]!
  }
  const fromContext = useContext(StoreRootContext)
  if (fromContext) {
    return fromContext
  }
  const container = getCurrentAppTarget()
  if (container) {
    return __storeRootByContainer.get(container) ?? null
  }
  const actionRoot = actionRoots?.getStore()
  if (actionRoot) return actionRoot
  if (isServerRendering()) {
    return null
  }
  return __activeStoreRoot
}

/** 获取当前组件/容器可用的 store root。 */
export const useStoreRoot = (): StoreRoot => {
  const root = resolveCurrentStoreRoot()
  if (!root) {
    // store 必须先通过 createStore().install() 或 attachStoreRoot() 建立 root。
    throw new Error('Store root not installed for current application/container')
  }
  return root
}

/** 创建一个应用级 store root。 */
export const createStore = (): StoreRoot => {
  const owner = createOwner()
  adoptOwner(owner, undefined)
  const stores = new Map<string, StoreInstance>()
  const plugins: StorePlugin[] = []

  const root: StoreRoot = {
    _s: stores,
    _p: plugins,
    install: (_app: unknown, _options: unknown[]) => {
      // install 保持轻量，只负责把 root 放进当前 Rue 容器上下文。
      attachStoreRoot(root)
    },
    use: (plugin: StorePlugin) => {
      if (!storeOwners.has(root) || typeof plugin !== 'function') {
        return root
      }
      plugins.push(plugin)
      // 后注册的插件也要补装到已创建的 store，保持 root.use 的顺序语义。
      Array.from(stores.entries()).forEach(([id, store]) => {
        installStorePlugins(root, store, id)
      })
      return root
    },
    dispose: () => {
      if (!storeOwners.delete(root)) return
      if (__activeStoreRoot === root) __activeStoreRoot = null
      const instances = Array.from(stores.values())
      stores.clear()
      plugins.length = 0
      const errors: unknown[] = []
      for (const store of instances) {
        if (!instanceOwners.has(store)) continue
        try {
          store.$dispose()
        } catch (error) {
          errors.push(error)
        }
      }
      try {
        disposeOwner(owner)
      } catch (error) {
        errors.push(error)
      }
      if (errors.length === 1) throw errors[0]
      if (errors.length > 1) throw new AggregateError(errors, 'Store root cleanup failed')
    },
  }

  runWithOwner(owner, () => {
    provideContext(StoreRootContext, () => root)
  })
  pendingSetups.set(root, new Set())
  storeOwners.set(root, owner)
  return root
}

const createStoreInstance = (
  root: StoreRoot,
  storeOwner: ReturnType<typeof createOwner>,
  id: string,
  input: DefineStoreOptions | SetupStoreFactory,
): StoreInstance => {
  const stateAccessors = new Map<string, StateAccessor>()
  const state = signal<StateTree>({})
  // 缺失键从空原型读取，保持对状态的订阅，不产生自有属性或影响 in 判断。
  const missingKeys = new Proxy(Object.create(null), {
    get: (_, key) => {
      if (typeof key === 'string') state.get()
      return undefined
    },
  })
  const store = Object.create(missingKeys) as StoreInstance
  const sources = new Map<string, SignalHandle<any>>()
  let disposed = false
  const defineStateProperty = (key: string, accessor: StateAccessor) => {
    stateAccessors.set(key, accessor)
    Object.defineProperty(store, key, {
      enumerable: true,
      configurable: true,
      get: accessor.get,
      set: accessor.set,
    })
  }
  const ensureStateKeys = (next = state.peek()) => {
    for (const key of stateAccessors.keys()) {
      if (!sources.has(key) && !Object.hasOwn(next, key)) {
        delete store[key]
        stateAccessors.delete(key)
      }
    }
    Object.keys(next).forEach(key => {
      if (stateAccessors.has(key)) return
      defineStateProperty(key, {
        get: () => readPath(state.get(), [key]),
        set: value => writePath(state, [key], value),
      })
    })
  }
  const get = (): StateTree => {
    const snapshot = { ...state.get() }
    sources.forEach((source, key) => {
      snapshot[key] = source.get()
    })
    return snapshot
  }
  const pathValues = new Map<string, ReturnType<typeof computed>>()
  const getPath = (path: StorePath): any => {
    const keys = normalizePath(path)
    if (!keys.length) return get()
    const source = sources.get(String(keys[0]))
    if (disposed) {
      return source ? readPath(source.get(), keys.slice(1)) : readPath(state.get(), keys)
    }
    const cacheKey = JSON.stringify(keys)
    let value = pathValues.get(cacheKey)
    if (!value) {
      value = runWithOwner(storeOwner, () =>
        computed(() =>
          source ? readPath(source.get(), keys.slice(1)) : readPath(state.get(), keys),
        ),
      )
      if (!value) {
        return source ? readPath(source.get(), keys.slice(1)) : readPath(state.get(), keys)
      }
      pathValues.set(cacheKey, value)
    }
    return value.get()
  }
  const peekPath = (keys: Array<string | number>): any => {
    if (!keys.length) {
      const snapshot = { ...state.peek() }
      sources.forEach((source, key) => {
        snapshot[key] = source.peek()
      })
      return snapshot
    }
    const source = sources.get(String(keys[0]))
    return source ? readPath(source.peek(), keys.slice(1)) : readPath(state.peek(), keys)
  }
  const set = (path: StorePath, value: unknown) => {
    const keys = normalizePath(path)
    if (!keys.length) {
      batch(() => {
        const next = { ...(value as StateTree) }
        sources.forEach((source, key) => {
          source.set(next[key])
          delete next[key]
        })
        ensureStateKeys(next)
        state.set(next)
      })
      return
    }
    const source = sources.get(String(keys[0]))
    if (source) writePath(source, keys.slice(1), value)
    else {
      batch(() => writePath(state, keys, value, ensureStateKeys))
    }
  }
  const update = (path: StorePath, updater: (value: any) => unknown) => {
    const keys = normalizePath(path)
    set(keys, updater(peekPath(keys)))
  }
  const mutatePath = (path: StorePath, mutator: (value: any) => void) => {
    const keys = normalizePath(path)
    const draft = cloneValue(peekPath(keys))
    mutator(draft)
    set(keys, draft)
  }

  Object.defineProperties(store, {
    get: { value: get },
    getPath: { value: getPath },
    set: { value: set },
    update: { value: update },
    mutatePath: { value: mutatePath },
  })

  if (typeof input === 'function') {
    // 函数式 store：函数返回的 method 作为 action，ref-like 值作为 state/getter，其余值作为可写 state。
    const setupStore = input()
    Object.keys(setupStore).forEach(key => {
      const value = setupStore[key]
      if (typeof value === 'function') {
        // action 调用时绑定 this 到 store 并压入所属 root，保证跨 store 调用不串 root。
        Object.defineProperty(store, key, {
          enumerable: true,
          configurable: true,
          value: (...args: any[]) => withActionRoot(root, () => value.apply(store, args)),
        })
        return
      }

      if (isRefLike(value)) {
        const writable = isWritableRefLike(value)
        const descriptor: PropertyDescriptor = {
          enumerable: true,
          configurable: true,
          get: () => readReactiveValue(value),
        }
        if (writable) {
          const source = asWritableSource(value)
          sources.set(key, source)
          // 可写 Signal/ref 进入状态；computed 只作为 getter。
          descriptor.set = nextValue => {
            source.set(nextValue)
          }
          stateAccessors.set(key, {
            get: () => source.get(),
            set: nextValue => {
              source.set(nextValue)
            },
          })
        }
        if (isRef(value) && isSignalHandleLike(value)) {
          propertyRefs.set(descriptor.get!, { source: value, set: descriptor.set })
        }
        Object.defineProperty(store, key, descriptor)
        return
      }

      writePath(state, [key], value)
      ensureStateKeys()
    })
  } else {
    // 对象配置式 store：state 先转为 Signal，再依次挂载 getter 和 action。
    const options = input
    const sourceState = (options.state ? options.state() : {}) as StateTree
    state.set(sourceState)
    ensureStateKeys()

    Object.keys(options.getters || {}).forEach(key => {
      const getter = options.getters?.[key]
      if (!getter) {
        return
      }
      // getter 用 computed 包装，保持 Rue 响应式依赖追踪与缓存语义，同时绑定所属 root。
      const value = computed(() => withStoreRoot(root, () => getter.call(store, store)))
      const read = () => value.get()
      propertyRefs.set(read, { source: value })
      Object.defineProperty(store, key, {
        enumerable: true,
        configurable: true,
        get: read,
      })
    })

    Object.keys(options.actions || {}).forEach(key => {
      const action = options.actions?.[key]
      if (!action) {
        return
      }
      // action 与函数式 store 一致，调用时以 store 作为 this 并绑定所属 root。
      Object.defineProperty(store, key, {
        enumerable: true,
        configurable: true,
        value: (...args: any[]) => withActionRoot(root, () => action.apply(store, args)),
      })
    })
  }

  const initialState = cloneValue(get())
  const patch = (value: Partial<StateTree> | ((state: StateTree) => void)) =>
    batch(() => {
      if (typeof value === 'function') {
        mutatePath([], value as (state: StateTree) => void)
      } else if (isPlainObject(value)) {
        const seen = new WeakMap<object, unknown>()
        const apply = (object: Record<string, unknown>, prefix: Array<string | number> = []) => {
          Object.keys(object).forEach(key => {
            const path = [...prefix, key]
            const nextValue = object[key]
            if (
              isPlainObject(nextValue) &&
              Object.keys(nextValue).length > 0 &&
              isPlainObject(peekPath(path))
            ) {
              apply(nextValue, path)
            } else {
              set(path, cloneValue(nextValue, seen))
            }
          })
        }
        apply(value)
      }
    })
  const replaceState = (nextState: StateTree) => {
    if (!isPlainObject(nextState)) {
      return
    }
    set([], cloneValue(nextState))
  }
  type SubscriberEntry = {
    callback: StoreSubscription
  }
  const subscribers = new Set<SubscriberEntry>()
  let subscriberStop: EffectHandle | null = null
  const notifySubscriber = (entry: SubscriberEntry) =>
    withStoreRoot(root, () =>
      untrack(() => {
        const snapshot = cloneValue(get())
        try {
          entry.callback({ storeId: id }, snapshot)
        } catch {}
      }),
    )
  const ensureSubscriberEffect = () => {
    if (subscriberStop || disposed) {
      return
    }
    let initialized = false
    const stop = runWithOwner(storeOwner, () =>
      watchEffect(() => {
        // Track the store once per run. Earlier subscribers may write before the next delivery.
        get()
        const shouldInvoke = initialized
        initialized = true
        if (!shouldInvoke || subscribers.size === 0) {
          return
        }
        for (const entry of Array.from(subscribers)) {
          if (disposed || !subscribers.has(entry)) {
            continue
          }
          notifySubscriber(entry)
        }
      }),
    ) as EffectHandle | undefined
    if (stop) {
      subscriberStop = stop
    }
  }
  const subscribe = (callback: StoreSubscription, options?: { immediate?: boolean }) => {
    if (disposed || storeOwners.get(root) === undefined) {
      return () => {}
    }
    const entry: SubscriberEntry = { callback }
    ensureSubscriberEffect()
    subscribers.add(entry)
    if (options?.immediate) {
      notifySubscriber(entry)
    }
    return () => {
      if (!subscribers.delete(entry)) {
        return
      }
      if (subscribers.size === 0 && subscriberStop) {
        subscriberStop.dispose()
        subscriberStop = null
      }
    }
  }
  const detach = () => {
    disposed = true
    subscribers.clear()
    subscriberStop = null
    pathValues.clear()
    instanceOwners.delete(store)
    if (root._s.get(id) === store) root._s.delete(id)
  }
  Object.defineProperties(store, {
    $id: { enumerable: true, get: () => id },
    $state: { get, set: replaceState },
    $patch: { value: patch },
    $set: {
      value: (path: StorePath, value: unknown) =>
        typeof value === 'function' ? update(path, value as (v: any) => unknown) : set(path, value),
    },
    $reset: {
      value: () => {
        set([], cloneValue(initialState))
      },
    },
    subscribe: { value: subscribe },
    $subscribe: { value: subscribe },
    $dispose: {
      configurable: true,
      value: () => {
        if (disposed) {
          return
        }
        detach()
        disposeOwner(storeOwner)
      },
    },
  })

  instanceOwners.set(store, storeOwner)
  onScopeDispose(() => {
    if (!disposed) detach()
  })
  return store
}

type SetupValue<T> = T extends { get(): infer V; peek(): unknown } ? V : T
type SetupFields<T> = {
  [K in keyof T as T[K] extends { readonly __isReadonly__: true } ? never : K]: SetupValue<T[K]>
} & {
  readonly [K in keyof T as T[K] extends { readonly __isReadonly__: true } ? K : never]: SetupValue<
    T[K]
  >
}

export function defineStore<T extends Record<string, unknown>>(
  id: string,
  setup: () => T,
): (root?: StoreRoot) => StoreInstance & SetupFields<T>

export function defineStore<G extends NonNullable<DefineStoreOptions['getters']>>(
  id: string,
  options: DefineStoreOptions & { getters: G },
): (root?: StoreRoot) => StoreInstance & { readonly [K in keyof G]: ReturnType<G[K]> }

/** 定义函数式 store，返回可在组件或外部调用的 useStore 函数。 */
export function defineStore<TStore extends StoreInstance = StoreInstance>(
  id: string,
  setup: SetupStoreFactory,
): (root?: StoreRoot) => TStore

/** 定义对象配置式 store，返回可在组件或外部调用的 useStore 函数。 */
export function defineStore<TStore extends StoreInstance = StoreInstance>(
  id: string,
  options: DefineStoreOptions,
): (root?: StoreRoot) => TStore

/**
 * 定义一个 store。
 *
 * 返回的 useStore 会按 root 缓存实例：同一个 root 和 id 只创建一次 store；
 * 未显式传入 root 时，会从当前 Rue 容器或活动 root 中解析。
 */
export function defineStore<TStore extends StoreInstance = StoreInstance>(
  id: string,
  input: DefineStoreOptions | SetupStoreFactory,
) {
  const useDefinedStore = (root?: StoreRoot): TStore => {
    const targetRoot = root || useStoreRoot()
    const rootOwner = storeOwners.get(targetRoot)
    if (rootOwner === undefined) throw new Error('Store root has been disposed')
    const existing = targetRoot._s.get(id)
    if (existing) {
      // 同一个 root 下的 store 是单例，重复调用 useStore 复用已有实例。
      return existing as TStore
    }

    const pending = pendingSetups.get(targetRoot)!
    if (pending.has(id)) throw new Error(`Circular store setup for "${id}"`)
    const storeOwner = createOwner()
    adoptOwner(storeOwner, rootOwner)
    let store: StoreInstance | undefined
    pending.add(id)
    try {
      store = withStoreRoot(targetRoot, () =>
        runWithOwner(storeOwner, () => createStoreInstance(targetRoot, storeOwner, id, input)),
      )!
      pending.delete(id)
      if (!storeOwners.has(targetRoot)) throw new Error('Store disposed during initialization')

      // 字段和销毁钩子已就绪，插件重入时可复用当前实例。
      targetRoot._s.set(id, store)
      pluginProgress.set(store, { next: 0, running: false })
      installStorePlugins(targetRoot, store, id)
      if (targetRoot._s.get(id) !== store) throw new Error('Store disposed during initialization')
      return store as TStore
    } catch (error) {
      pending.delete(id)
      if (store && targetRoot._s.get(id) === store) targetRoot._s.delete(id)
      try {
        disposeOwner(storeOwner)
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Store initialization failed')
      }
      throw error
    }
  }

  Object.defineProperty(useDefinedStore, '$id', {
    enumerable: false,
    configurable: true,
    // 暴露给调试/插件场景识别 useStore 对应的 store id。
    value: id,
  })

  return useDefinedStore
}

// 只有读写函数都匹配时才复用原始句柄。
const propertyRefs = new WeakMap<
  () => unknown,
  { source: RefLike; set?: PropertyDescriptor['set'] }
>()
const fieldRefs = new WeakMap<
  StoreInstance,
  Map<string, ReturnType<typeof computed> | ReturnType<typeof ref>>
>()

const getFieldRef = (store: StoreInstance, key: string, descriptor: PropertyDescriptor) => {
  const original = descriptor.get && propertyRefs.get(descriptor.get)
  if (original && original.set === descriptor.set) return original.source

  let fields = fieldRefs.get(store)
  if (!fields) {
    fields = new Map()
    fieldRefs.set(store, fields)
  }
  const writable = typeof descriptor.set === 'function'
  const cached = fields.get(key)
  if (cached && isWritableRefLike(cached) === writable) return cached

  const get = () => store[key]
  const set = (next: unknown) => {
    if (Object.hasOwn(store, key)) store[key] = next
    else store.set(key, next)
  }
  const create = () => (writable ? computed({ get, set }) : computed(get))
  const owner = instanceOwners.get(store)
  const field = owner === undefined ? create() : runWithOwner(owner, create)!
  fields.set(key, field)
  return field
}

type StoreFieldRef<T, K extends keyof T> =
  (<U>() => U extends Pick<T, K> ? 1 : 2) extends <U>() => U extends Readonly<Pick<T, K>> ? 1 : 2
    ? ReturnType<typeof computed<T[K]>>
    : ReturnType<typeof ref<T[K]>>

/** 将 store 上的 state/getter 暴露为 Rue 引用。 */
export const storeToRefs = <TStore extends StoreInstance>(store: TStore) => {
  const refs = Object.create(null) as Record<string, RefLike>
  Object.keys(store).forEach(key => {
    if (key.startsWith('$')) {
      // 内置方法和元属性不参与转换。
      return
    }

    const descriptor = Object.getOwnPropertyDescriptor(store, key)
    if (!descriptor) {
      return
    }

    if ('value' in descriptor && typeof descriptor.value === 'function') {
      // action 是普通函数值，storeToRefs 只返回状态/getter。
      return
    }

    refs[key] = getFieldRef(store, key, descriptor)
  })
  return refs as {
    [K in keyof TStore as K extends `$${string}`
      ? never
      : TStore[K] extends (...args: any[]) => any
        ? never
        : K]: StoreFieldRef<TStore, K>
  }
}
