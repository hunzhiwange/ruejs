# 事件处理 {#event-handling}

## 监听事件 {#listening-to-events}

在 Rue 中，我们使用 JSX 的事件处理器属性来监听 DOM 事件并在触发时运行 JavaScript。事件处理器使用 `on` 前缀，例如 `onClick`、`onInput`、`onSubmit` 等。

把函数传给事件属性。写 `onClick={save}` 会在点击时调用 `save`。如果需要传入参数，使用 `onClick={() => save(id)}`。直接写 `onClick={save(id)}` 会在渲染时调用函数。

## 内联处理器 {#inline-handlers}

内联处理器通常用于简单的情况，例如：

```tsx
import { ref } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

const Counter: FC = () => {
  const count = ref(0)

  return (
    <div>
      <button onClick={() => count.value++}>加 1</button>
      <p>计数：{count.value}</p>
    </div>
  )
}
```

## 方法处理器 {#method-handlers}

然而，许多事件处理器的逻辑会更复杂，内联处理器可能不太可行。这就是为什么我们可以将事件处理器绑定到组件中定义的函数。

例如：

```tsx
import { ref } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

const Greeter: FC = () => {
  const name = ref('Rue.js')

  function greet(event: MouseEvent) {
    alert(`你好 ${name.value}！`)
    // `event` 是原生 DOM 事件
    if (event.target instanceof Element) {
      alert(event.target.tagName)
    }
  }

  return <button onClick={greet}>问候</button>
}
```

方法处理器会自动接收触发它的原生 DOM 事件对象——在上面的示例中，我们能够通过 `event.target` 访问调度事件的元素。

### 监听器中的 `this` {#listener-this}

原生元素在普通挂载和水合后遵循相同的规则。直接传入普通函数时，调用期间的 `this` 和 `event.currentTarget` 都指向绑定监听器的元素。即使点击的是按钮里的图标，下面的 `this` 仍然是按钮。箭头函数沿用外层的 `this`，通过 `bind` 绑定的函数则保留已绑定的值。

也可以传入带有 `handleEvent` 方法的对象。方法中的 `this` 指向该对象，可以用 `event.currentTarget` 访问元素。

```jsx
function showButton(event) {
  console.log(this === event.currentTarget) // true
}

const counter = {
  clicks: 0,
  handleEvent(event) {
    this.clicks++
    console.log(event.currentTarget, this.clicks)
  },
}

const Actions = () => (
  <div>
    <button onClick={showButton}>
      <span>查看</span>
    </button>
    <button onClick={counter}>计数</button>
  </div>
)
```

这些规则只适用于原生元素。自定义组件如何调用回调由组件自身决定。

另请参见：[为事件处理器添加类型](/guide/guide/typescript/composition-api#typing-event-handlers) <sup class="vt-badge ts" />

### 方法 vs 内联检测 {#method-vs-inline-detection}

在 JSX 中，内联处理器和方法处理器都是通过将函数传递给事件属性来使用的。区别纯粹在于代码组织和可读性。

## 在内联处理器中调用方法 {#calling-methods-in-inline-handlers}

除了直接绑定到方法名，我们也可以在内联处理器中调用方法。这允许我们向方法传递自定义参数而不是原生事件：

```tsx
import type { FC } from '@rue-js/rue'

const Messenger: FC = () => {
  function say(message: string) {
    alert(message)
  }

  return (
    <div>
      <button onClick={() => say('你好')}>说你好</button>
      <button onClick={() => say('再见')}>说再见</button>
    </div>
  )
}
```

## 在内联处理器中访问事件参数 {#accessing-event-argument-in-inline-handlers}

有时我们也需要在内联处理器中访问原始 DOM 事件。你可以将事件作为参数传递给方法：

```tsx
import type { FC } from '@rue-js/rue'

const Form: FC = () => {
  function warn(message: string, event?: Event) {
    // 现在我们可以访问原生事件
    if (event) {
      event.preventDefault()
    }
    alert(message)
  }

  return <button onClick={e => warn('表单还不能提交', e)}>提交</button>
}
```

## 控制默认行为与事件传播 {#event-handling-options}

在处理器中调用 `event.preventDefault()` 可以取消浏览器的默认行为。调用 `event.stopPropagation()` 可以阻止事件继续传播。两者可以独立使用。

```tsx
<form
  onSubmit={event => {
    event.preventDefault()
    save()
  }}
>
  <button type="submit">保存</button>
</form>
```

当按钮位于可点击的容器中时，可阻止按钮的点击事件冒泡到容器：

```tsx
<div onClick={openDetails}>
  <button
    onClick={event => {
      event.stopPropagation()
      removeItem()
    }}
  >
    删除
  </button>
</div>
```

如果只想响应容器自身的点击，在容器处理器中检查 `event.target === event.currentTarget`。

## 键盘与鼠标事件 {#keyboard-and-mouse-events}

使用 `event.key` 判断按键，使用 `ctrlKey`、`metaKey`、`shiftKey` 和 `altKey` 判断组合键。例如，在文本框中按 Ctrl + Enter 或 Command + Enter 提交：

```tsx
<textarea
  onKeyDown={event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      submit()
    }
  }}
/>
```

在鼠标处理器中，可以用 `event.button` 判断按下的按钮。主按钮、中键和次按钮的值分别为 `0`、`1` 和 `2`。

## 捕获阶段 {#listener-options}

默认情况下，点击按钮会先触发按钮的 `onClick`，再冒泡到父元素。要在按钮处理器之前执行代码，可以在父元素上使用 `onClickCapture`。

```tsx
<section onClickCapture={logClick}>
  <button onClick={save}>保存</button>
</section>
```

每次点击都会先调用 `logClick`，再调用 `save`。需要只监听一次或声明被动监听时，使用原生 DOM 的 `addEventListener` 选项，并在组件卸载时清理监听器。

查看[事件处理交互示例](/jsx/events)。
