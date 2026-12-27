# 响应式 API：核心 {#reactivity-api-core}

:::info 另请参阅
为了更好地理解响应式 API，建议阅读指南中的以下章节：

- [响应式基础](/guide/guide/essentials/reactivity-fundamentals)（将 API 偏好设置为组合式 API）
- [深入响应式系统](/guide/guide/extras/reactivity-in-depth)
  :::

## ref() {#ref}

接受一个内部值，返回一个响应式的、可更改的 ref 对象，此对象只有一个指向其内部值的属性 `.value`。

- **类型**

  ```ts
  function ref<T = any>(
    initial: T,
    options?: { equals?: (prev: T, next: T) => boolean } | null,
    forceGlobal?: boolean,
  ): Ref<T>

  interface Ref<T> {
    value: T
  }
  ```

- **详情**

  ref 对象是可更改的——也就是说，你可以为 `.value` 赋予新的值。它也是响应式的，即所有对 `.value` 的读取操作都会被追踪，写入操作会触发相关副作用。

  在 JSX child 的最终展示位置，Rue 会自动解包带有内部 Ref 标记（`__rue_ref__ === true`）的值，因此可以写 `<span>{count}</span>`。`computed()` 返回的 Ref 也遵循这一规则；普通 JavaScript 表达式、事件处理和属性绑定仍需显式读取 `.value`。Signal 不属于 Ref，展示时继续使用 `count.get()`。

  ```tsx
  const count = ref(0)
  const doubled = computed(() => count.value * 2)

  const view = (
    <>
      <span>{count}</span>
      <span>{doubled}</span>
      <input value={count.value} />
    </>
  )
  ```

  自动解包只发生在表达式计算完成后的最终展示边界，不会按是否存在 `value` 属性来解包普通对象，也不适用于 React 风格的 DOM `useRef`。

  Rue 中的 `ref()` 与运行时 Hook API 保持一致：除了初始值外，还支持传入 `options.equals` 自定义比较函数，以及可选的 `forceGlobal` 参数。`forceGlobal` 通常只用于底层封装、测试或需要跳过当前组件 Hook 槽位的场景。

  ref 基于 Signal；对象保持普通对象。使用路径 API、替换根值或经过编译的状态写入触发更新。

  [`shallowRef()`](/api/api/reactivity-advanced#shallowref) 只追踪根值，嵌套对象仍为普通对象。

- **示例**

  ```js
  const count = ref(0)
  console.log(count.value) // 0

  count.value = 1
  console.log(count.value) // 1

  const state = ref({ count: 1 }, { equals: (prev, next) => prev.count === next.count })

  state.value = { count: 1 } // 相等，不触发更新
  ```

- **另请参阅**
  - [指南 - ref() 的响应式基础](/guide/guide/essentials/reactivity-fundamentals#ref)
  - [指南 - 为 ref() 标注类型](/guide/guide/typescript/composition-api#typing-ref) <sup class="vt-badge ts" />

## computed() {#computed}

接受一个 [getter 函数](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Functions/get#description)，返回一个 getter 返回值的只读响应式 [ref](#ref) 对象。它也可以接受一个带有 `get` 和 `set` 函数的对象来创建一个可写的 ref 对象。

计算属性可以用 `getPath` 订阅字段，用 `peekPath` 读取字段。更新可写计算属性中的字段时，通过 setter 提交完整的新值，例如 `profile.update(prev => ({ ...prev, name: 'Rue' }))`。

- **类型**

  ```ts
  // 只读
  function computed<T>(
    getter: (oldValue: T | undefined) => T,
    // 见下方"计算属性调试"链接
    debuggerOptions?: DebuggerOptions,
  ): Readonly<Ref<Readonly<T>>>

  // 可写
  function computed<T>(
    options: {
      get: (oldValue: T | undefined) => T
      set: (value: T) => void
    },
    debuggerOptions?: DebuggerOptions,
  ): Ref<T>
  ```

- **示例**

  创建只读计算属性：

  ```js
  const count = ref(1)
  const plusOne = computed(() => count.value + 1)

  console.log(plusOne.value) // 2

  plusOne.value++ // 错误
  ```

  创建可写的计算属性：

  ```js
  const count = ref(1)
  const plusOne = computed({
    get: () => count.value + 1,
    set: val => {
      count.value = val - 1
    },
  })

  plusOne.value = 1
  console.log(count.value) // 0
  ```

  调试：

  ```js
  const plusOne = computed(() => count.value + 1, {
    onTrack(e) {
      debugger
    },
    onTrigger(e) {
      debugger
    },
  })
  ```

- **另请参阅**
  - [指南 - 计算属性](/guide/guide/essentials/computed)
  - [指南 - 计算属性调试](/guide/guide/extras/reactivity-in-depth#computed-debugging)
  - [指南 - 为 computed() 标注类型](/guide/guide/typescript/composition-api#typing-computed) <sup class="vt-badge ts" />
  - [指南 - 性能 - 计算属性稳定性](/guide/guide/best-practices/performance#computed-stability)

## signal() {#signal}

创建状态句柄，支持根值读写和显式路径读写。对象不会转换为代理。

```ts
import { signal, computed, watch } from '@rue-js/rue'

const state = signal({ user: { name: 'Rue' }, count: 0 })
const name = computed(() => state.getPath('user.name'))
const watcher = watch(
  () => state.getPath(['user', 'name']),
  name => console.log(name),
  { flush: 'sync' },
)
state.setPath('user.name', 'Signal')
state.updatePath('count', value => Number(value) + 1)
const snapshot = structuredClone(state.get())
state.set(snapshot)
watcher.dispose()
name.dispose()
state.dispose()
```

`get()` 追踪根读取，`peek()` 不收集依赖，两者都返回当前值而不克隆。`getPath(path)` 追踪路径，`peekPath(path)` 读取路径而不收集依赖，`setPath(path, value)` 写入，`updatePath(path, updater)` 基于当前路径值更新。路径可使用点分字符串或键数组；例如 `user.name` 与 `['user', 'name']` 等价，含点的单个键使用 `['user.name']`。路径读取返回 `unknown`，在 TypeScript 中按数据结构缩窄类型。

原地路径更新可保持对象引用不变；通过普通对象引用写入不会通知依赖。组件成员语法需要 Rue SWC 的 `useState` 编译支持。

### 旧对象 API 迁移

`reactive()` 与 `readonly()` 已删除。对象状态使用 Signal 或编译 `useState`，只读派生值使用不带 setter 的 `computed`。详见[迁移说明](/guide/guide/extras/reactivity-in-depth#migration)。

## watchEffect() {#watcheffect}

立即运行一个函数，同时响应式地追踪其依赖，并在依赖更改时重新运行。

- **类型**

  ```ts
  function watchEffect(
    effect: (onCleanup: OnCleanup) => unknown,
    options?: WatchEffectOptions,
  ): WatchHandle

  type OnCleanup = (cleanupFn: () => void) => void

  interface WatchEffectOptions {
    flush?: 'pre' | 'post' | 'sync' // 默认：'pre'
    scheduler?: (run: () => void) => void
    debounce?: number
  }

  interface WatchHandle {
    readonly id: number
    dispose(): void
    free(): void
    [Symbol.dispose](): void
  }
  ```

- **详情**

  第一个参数是要运行的 effect 函数。effect 函数接收一个可用于注册清理回调的函数。清理回调将在 effect 下次重新运行之前被调用，可用于清理失效的副作用，例如待处理的异步请求（见下方示例）。

  effect 首轮立即运行。默认的 `flush: 'pre'` 跟随当前响应式调度模式。`'sync'` 会在依赖失效时同步刷新，`'post'` 会合并同轮更新，等当前刷新完成后再运行。自定义 `scheduler(run)` 优先级最高，由调用方安排后续执行。其次是 `debounce`，每次写入都会重新计算以毫秒为单位的等待时间。

  effect 也可以直接返回清理函数。本轮注册和返回的清理函数会按顺序在下次执行前、手动调用句柄的 `dispose()` 或组件卸载时运行。清理期间读取的数据不会成为依赖。异步 effect 可在等待请求前注册取消操作。

- **示例**

  ```js
  const count = ref(0)

  watchEffect(() => console.log(count.value))
  // -> 输出 0

  count.value++
  // -> 输出 1
  ```

  停止侦听器：

  ```js
  const handle = watchEffect(() => {})
  handle.dispose()
  ```

  副作用清理：

  ```js
  watchEffect(async onCleanup => {
    const { response, cancel } = doAsyncWork(id.value)
    // 如果 `id` 更改，将调用 `cancel`，
    // 取消先前的请求（如果尚未完成）
    onCleanup(cancel)
    data.value = await response
  })
  ```

  选项：

  ```js
  watchEffect(() => {}, {
    flush: 'post',
  })
  ```

- **另请参阅**
  - [指南 - 侦听器](/guide/guide/essentials/watchers#watcheffect)

## watchEffect 刷新选项 {#watchposteffect}

`watchPostEffect` 和 `watchSyncEffect` 别名已从 compiler-only 公共能力面移除。请分别使用 `watchEffect(effect, { flush: 'post' })` 与 `watchEffect(effect, { flush: 'sync' })`。

## watch() {#watch}

侦听一个或多个响应式数据源，并在数据源变化时调用回调函数。

- **类型**

  ```ts
  // 侦听单个源
  function watch<T>(
    source: WatchSource<T>,
    callback: WatchCallback<T>,
    options?: WatchOptions,
  ): WatchHandle

  // 侦听多个源
  function watch<T>(
    sources: WatchSource<T>[],
    callback: WatchCallback<T[]>,
    options?: WatchOptions,
  ): WatchHandle

  type WatchCallback<T> = (
    value: T,
    oldValue: T | undefined,
    onCleanup: (cleanupFn: () => void) => void,
  ) => unknown

  type WatchSource<T> =
    | Ref<T> // ref
    | (() => T) // getter

  interface WatchOptions<T = unknown> extends WatchEffectOptions {
    immediate?: boolean // 默认：false
    deep?: boolean | number // 默认：false
    equals?: (previous: T, next: T) => boolean
    once?: boolean // 默认：false
  }

  interface WatchHandle {
    readonly id: number
    dispose(): void
    free(): void
    [Symbol.dispose](): void
  }
  ```

  > 为便于阅读，类型已简化。

- **详情**

  `watch()` 默认是懒侦听的——即回调仅在侦听源更改时被调用。

  第一个参数是侦听器的**源**。源可以是以下之一：
  - 返回值的 getter 函数
  - ref
  - Signal 或 computed 句柄，以及只暴露无参 `get()` 的普通对象
  - 包含响应式字段的普通记录
  - ...或上述内容的数组。

  第二个参数是源更改时调用的回调。回调接收三个参数：新值、旧值和用于注册副作用清理回调的函数。清理回调将在 effect 下次重新运行之前被调用，可用于清理失效的副作用，例如待处理的异步请求。回调也可以直接返回清理函数。

  当侦听多个源时，回调接收新值和旧值两个数组。修改新值数组的元素位置或长度不会影响下次回调的旧值。浅层侦听保留对象元素的引用。

  直接侦听 ref 或将它列为多源数组的一项时，调用 [`triggerRef()`](/api/api/reactivity-advanced#triggerref) 会触发回调，即使值的引用相同。同一帧内的刷新按侦听器的调度规则合并。侦听 getter 时仍比较它的返回值；显式提供 `watch` 的 `equals` 时，由它决定是否调用回调。比较器读取的响应式值不会成为侦听源。

  第三个可选参数是一个 options 对象，支持以下选项：
  - **`immediate`**：在侦听器创建时立即触发回调。单源首次调用时旧值为 `undefined`，多源则为各项均为 `undefined` 的数组。
  - **`deep`**：如果源是对象，则强制深度遍历，以便在深度变更时触发回调。在版本中，这也可以是指示最大遍历深度的数字。请参阅 [深度侦听器](/guide/guide/essentials/watchers#deep-watchers)。
  - **`flush`**：调整回调的刷新时机。请参阅 [回调刷新时机](/guide/guide/essentials/watchers#callback-flush-timing) 和 [`watchEffect()`](/api/api/reactivity-core#watcheffect)。
  - **`once`**：只运行一次回调。侦听器在第一次回调运行后自动停止。

  与 [`watchEffect()`](#watcheffect) 相比，`watch()` 使我们能够：
  - 惰性地执行副作用；
  - 更具体地说明应该触发侦听器重新运行的状态；
  - 访问侦听状态的先前值和当前值。

- **示例**

  侦听 getter：

  ```js
  const state = signal({ count: 0 })
  watch(
    () => state.getPath('count'),
    (count, prevCount) => {
      /* ... */
    },
  )
  ```

  侦听 ref：

  ```js
  const count = ref(0)
  watch(count, (count, prevCount) => {
    /* ... */
  })
  ```

  当侦听多个源时，回调接收包含对应源数组的新值/旧值的数组：

  ```js
  watch([fooRef, barRef], ([foo, bar], [prevFoo, prevBar]) => {
    /* ... */
  })
  ```

  普通记录同时包含无参 `get()` 和其他自有可枚举字段时，`watch` 默认深度侦听这些字段。传入 `deep: false` 可关闭遍历，传入数字可限制遍历层数。要侦听业务方法的返回值，可以显式传入函数。

  ```js
  const x = ref(0)
  const record = { x, get: () => x.value * 2 }
  watch(record, () => console.log(x.value)) // 跟踪字段 x
  watch(
    () => record.get(),
    doubled => console.log(doubled),
  ) // 跟踪方法返回值
  ```

  用 `watch(() => state.getPath(path), callback)` 侦听路径。替换根值后，侦听器会在新根上读取同一路径。侦听 signal、getter 或路径时，默认按值或引用比较。开启 `deep: true` 后，通过 signal 写入子路径也会触发比较，回调接收当前值与上次采样的快照。数字深度只复制指定层数，边界之外保留引用。直接修改普通对象不会触发通知。调用返回句柄的 `dispose()` 可停止侦听。

  `watch()` 与 [`watchEffect()`](#watcheffect) 共享刷新时机和调度选项：

  ```js
  watch(source, callback, {
    flush: 'post',
  })
  ```

  停止侦听器：

  ```js
  const handle = watch(source, callback)
  handle.dispose()
  ```

  副作用清理：

  ```js
  watch(id, async (newId, oldId, onCleanup) => {
    const { response, cancel } = doAsyncWork(newId)
    // 如果 `id` 更改，将调用 `cancel`，
    // 取消先前的请求（如果尚未完成）
    onCleanup(cancel)
    data.value = await response
  })
  ```

- **另请参阅**
  - [指南 - 侦听器](/guide/guide/essentials/watchers)

## onWatcherCleanup（已移除） {#onwatchercleanup}

请使用 `watch` 回调第三参数或 `watchEffect` 回调第一参数提供的 `onCleanup`。
