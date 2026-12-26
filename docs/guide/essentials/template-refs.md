# 模板引用 {#template-refs}

虽然 Rue 的声明式渲染模型为你抽象了大部分直接 DOM 操作，但在某些情况下，我们仍然需要直接访问底层 DOM 元素。为实现这一点，我们可以使用 `ref` 属性：

```tsx
<input ref={inputRef} />
```

`ref` 是一个特殊的属性，类似于列表渲染章节中讨论的 `key` 属性。它允许我们在元素挂载后直接引用特定的 DOM 元素或子组件实例。这可能很有用，例如，当你想在组件挂载时以编程方式聚焦输入框，或在元素上初始化第三方库时。

## 访问引用 {#accessing-the-refs}

要获取引用，通常在组件中使用 `useRef()`：

```tsx
import { onMounted, useRef } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

const InputFocus: FC = () => {
  const inputRef = useRef<HTMLInputElement>()

  onMounted(() => {
    inputRef.current?.focus?.()
  })

  return <input ref={inputRef} />
}
```

注意你只能**在组件挂载后**访问 ref。在第一次渲染之前元素还不存在，因此 `current` 通常是 `undefined`；元素卸载后它也会被清空。

`useRef()` 返回的是稳定但**非响应式**的容器。它适合命令式访问 DOM 或组件实例；如果你需要在 ref 写入后执行逻辑，请使用 `onMounted()`、`onUpdated()` 或函数 ref，而不是依赖 `watchEffect()` 追踪 `current`。

例如：

```tsx
import { onUpdated, useRef } from '@rue-js/rue'

const inputRef = useRef<HTMLInputElement>()

onUpdated(() => {
  inputRef.current?.focus?.()
})
```

另请参见：[为模板引用添加类型](/guide/guide/typescript/composition-api#typing-template-refs) <sup class="vt-badge ts" />

## Fragment 上的引用 {#fragment-refs}

需要同时访问多个元素时，可以给显式导入的 `<Fragment>` 绑定 `ref`。它不会添加包装元素。`<>...</>` 简写不能传入属性。

```tsx
import { Fragment, onMounted, useRef } from '@rue-js/rue'

function MessageList({ messages }: { messages: { id: number; text: string }[] }) {
  const articles = useRef<readonly Element[] | null>(null)

  onMounted(() => {
    const first = articles.current?.[0]
    if (first instanceof HTMLElement) first.focus()
  })

  return (
    <Fragment ref={articles}>
      {messages.map(msg => (
        <article key={msg.id} tabIndex={-1}>
          {msg.text}
        </article>
      ))}
    </Fragment>
  )
}
```

`current` 按 DOM 顺序包含顶层元素。嵌套 Fragment 和多根组件渲染出的顶层元素也会包含在内。文本、注释和元素内部的后代不计入集合。

- 挂载后，没有元素时得到空数组。增删或重排节点时，Rue 原地更新同一个数组。请将它视为只读集合，需要快照时使用 `Array.from(articles.current ?? [])`。
- 初始元素在挂载时可用。Rue 在更新 DOM 时同步集合。修改列表数据后，如果渲染还在队列中，可以用 `await nextTick()` 等待这次渲染完成。数组变化不会触发响应式更新。
- 集合跟随 Rue 的渲染结果。直接调用原生 DOM 方法增删或移动元素不会通知 Rue，请通过更新数据来调整列表。
- 卸载时，Rue 清空数组并将 `current` 设为 `null`。函数 ref 在挂载时收到数组，在卸载时收到 `null`，列表变化不会重复调用它。

## 组件上的引用 {#ref-on-component}

> 本部分假设你了解 [组件](/guide/guide/essentials/component-basics)。如果你还不熟悉，可以跳过并在之后回来查看。

`ref` 也可以在子组件上使用。在这种情况下，引用将是组件实例：

```tsx
import { onMounted, useRef } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'
import Child from './Child'

type ChildExpose = {
  focus: () => void
}

const Parent: FC = () => {
  const childRef = useRef<ChildExpose>()

  onMounted(() => {
    // childRef.current 将持有 <Child /> 的实例
    // 可以访问子组件的公开方法和属性
    childRef.current?.focus()
  })

  return <Child ref={childRef} />
}
```

被引用的实例将与子组件的 `this` 相同，这意味着父组件可以完全访问子组件的每个属性和方法。这使得在父子之间创建紧密耦合的实现细节变得容易，因此组件引用应该只在绝对需要时使用——在大多数情况下，你应该首先尝试使用标准的 props 和 emit 接口来实现父子交互。

### 暴露公共接口 {#exposing-public-interface}

默认情况下，组件是**私有的**：引用子组件的父组件无法访问任何东西，除非子组件选择使用导出暴露公共接口：

```tsx
import { ref } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

// 子组件
const Child: FC = () => {
  const a = 1
  const b = ref(2)

  // 通过命名导出暴露公共接口
  // 父组件可以通过 ref 访问这些值
  return <div>子组件</div>
}

// 暴露给父组件的公共属性
export type ChildExpose = {
  a: number
  b: number
}

export default Child
```

当父组件通过模板引用获取此组件的实例时，获取的实例将具有 `{ a: number, b: number }` 的形状（refs 会自动解包，就像普通实例上一样）。

注意，必须在任何异步操作之前完成暴露。否则，在 await 操作之后暴露的属性和方法将不可访问。

另请参见：[为组件模板引用添加类型](/guide/guide/typescript/composition-api#typing-component-template-refs) <sup class="vt-badge ts" />

## 列表中的引用 {#refs-inside-list}

当在列表渲染中使用 `ref` 时，相应的 ref 应该包含一个数组值，在挂载后会被填充元素：

```tsx
import { onMounted, useRef } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

const ListWithRefs: FC = () => {
  const list = [
    { id: 1, name: '项目 1' },
    { id: 2, name: '项目 2' },
    { id: 3, name: '项目 3' },
  ]

  const itemRefs = useRef<Array<HTMLLIElement | null>>([])

  onMounted(() => {
    console.log(itemRefs.current)
    // [li, li, li]
  })

  return (
    <ul>
      {list.map((item, index) => (
        <li
          key={item.id}
          ref={el => {
            if (itemRefs.current) itemRefs.current[index] = el
          }}
        >
          {item.name}
        </li>
      ))}
    </ul>
  )
}
```

需要注意的是，ref 数组**不**保证与源数组顺序相同。

另外，`useRef()` 里的数组只是一个命令式容器；写入它不会触发重新渲染。

## 函数式引用 {#function-refs}

除了把 `ref` 绑定到 `useRef()` 返回的对象，`ref` 属性也可以直接绑定到一个函数。直接绑定、通过属性展开传入以及水合时，函数 ref 都会在绑定时收到 DOM 元素。更新其他属性时，同一个 ref 会继续持有该元素。

```tsx
const elementRef = useRef<HTMLInputElement>()

return (
  <input
    ref={el => {
      elementRef.current = el ?? undefined
    }}
  />
)
```

这样你可以完全控制引用存储方式。当然，你也可以使用方法代替内联函数。

### 清理函数 {#cleanup-function}

元素卸载、移除 ref 或换用另一个 ref 时，Rue 会先释放旧绑定。如果绑定时返回了清理函数，Rue 会调用它一次；否则，原回调会收到 `null`。例如，下面的清理函数会停止观察该元素：

```tsx
const observe = (el: Element | null) => {
  if (!el) return
  const observer = new ResizeObserver(entries => console.log(entries[0].contentRect))
  observer.observe(el)
  return () => observer.disconnect()
}

return <section {...{ ref: observe }} />
```

列表中的每一项也可以用接收 `null` 的回调维护自己的记录：

```tsx
const ItemList: FC = () => {
  const itemRefs = new Map<number, HTMLLIElement>()

  const setItemRef = (id: number) => (el: HTMLLIElement | null) => {
    if (!el) {
      itemRefs.delete(id)
      return
    }

    itemRefs.set(id, el)
  }

  return (
    <ul>
      {items.value.map(item => (
        <li key={item.id} ref={setItemRef(item.id)}>
          {item.name}
        </li>
      ))}
    </ul>
  )
}
```

## 引用组件实例的方法 {#referencing-component-methods}

当你需要调用子组件的方法时，模板引用特别有用：

```tsx
import { useRef } from '@rue-js/rue'

type ChildExpose = {
  doSomething: () => string
}

// 子组件
const ChildComponent: FC = () => {
  const internalData = ref('内部数据')

  const doSomething = () => {
    console.log('做点什么')
    return internalData.value
  }

  // 暴露给父组件的方法
  return <div>子组件</div>
}

// 父组件
const ParentComponent: FC = () => {
  const childRef = useRef<ChildExpose>()

  const handleClick = () => {
    // 调用子组件的方法
    const result = childRef.current?.doSomething()
    console.log('结果：', result)
  }

  return (
    <div>
      <ChildComponent ref={childRef} />
      <button onClick={handleClick}>调用子组件方法</button>
    </div>
  )
}
```

## 引用与响应式对象 {#refs-and-reactive-objects}

模板引用可保存在普通对象中；DOM 引用不需要响应式代理：

```tsx
const MyComponent: FC = () => {
  const refs = {
    input: null as HTMLInputElement | null,
    button: null as HTMLButtonElement | null,
  }

  onMounted(() => {
    refs.input?.focus()
    refs.button?.click()
  })

  return (
    <div>
      <input
        ref={el => {
          refs.input = el
        }}
      />
      <button
        ref={el => {
          refs.button = el
        }}
      >
        按钮
      </button>
    </div>
  )
}
```

这使得管理多个引用更加有条理。
