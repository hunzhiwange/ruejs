# 优先级 A 规则：必要 {#priority-a-rules-essential}

这些规则有助于防止错误，因此无论如何都要学习和遵守。例外可能存在，但应该非常罕见，并且只能由精通 JavaScript 和 Rue 的专家做出。

## 使用多词组件名称 {#use-multi-word-component-names}

用户组件名称应始终是多词的，除了根 `App` 组件。这[防止冲突](https://html.spec.whatwg.org/multipage/custom-elements.html#valid-custom-element-name)与现有和未来的 HTML 元素，因为所有 HTML 元素都是单个词的。

<div class="style-example style-example-bad">
<h3>Bad</h3>

```jsx
<Item />
```

</div>

<div class="style-example style-example-good">
<h3>Good</h3>

```jsx
<TodoItem />
```

</div>

## 使用详细的 prop 定义 {#use-detailed-prop-definitions}

在提交的代码中，prop 定义应始终尽可能详细，至少指定类型。

::: details 详细解释
详细的 [prop 定义](/guide/guide/components/props#prop-validation)有两个优点：

- 它们记录了组件的 API，因此很容易看到组件应该如何使用。
- 在开发中，TypeScript 和编辑器可以帮助你捕获潜在的错误来源。
  :::

<div class="style-example style-example-bad">
<h3>Bad</h3>

```tsx
// 这仅在原型设计时可用
type Props = {
  status?: string
}
```

</div>

<div class="style-example style-example-good">
<h3>Good</h3>

```tsx
type SyncStatus = 'syncing' | 'synced' | 'version-conflict' | 'error'

type Props = {
  status: SyncStatus
}
```

```tsx
// 更好！
type SyncStatus = 'syncing' | 'synced' | 'version-conflict' | 'error'

type Props = {
  status: SyncStatus
  retryCount?: number
  onRetry?: () => void
}
```

</div>

## 使用带 key 的列表渲染 {#use-keyed-lists}

使用 `.map()` 渲染可排序、插入或删除的列表时，为每一项提供稳定且唯一的 `key`。例如，使用记录的 ID 可以让输入框和组件状态随记录一起移动。数组索引会随排序改变，不适合作为这类列表的标识。

```tsx
<ul>
  {todos.value.map(todo => (
    <li key={todo.id}>{todo.text}</li>
  ))}
</ul>
```

## 过滤列表与控制列表显示 {#conditional-lists}

只显示部分数据时，先用 `.filter()` 筛选，再用 `.map()` 渲染。控制整个列表的显示时，将 `v-if` 放在容器上。

```tsx
<ul v-if={showUsers.value}>
  {users.value
    .filter(user => user.isActive)
    .map(user => (
      <li key={user.id}>{user.name}</li>
    ))}
</ul>
```

## 使用组件作用域样式 {#use-component-scoped-styling}

对于应用程序，顶层 `App` 组件和布局组件中的样式可能是全局的，但所有其他组件应始终使用作用域样式。

这与组件样式组织相关。作用域可以通过 [CSS modules](https://github.com/css-modules/css-modules)、基于类的策略（如 [BEM](http://getbem.com/)）或其他库/约定来实现。

**组件库应该优先使用稳定、可覆盖的类名策略。**

这使得覆盖内部样式更容易，使用不会具有太高特异性的人类可读类名，但仍不太可能产生冲突。

::: details 详细解释
如果你正在开发大型项目，与其他开发人员一起工作，或者有时包含第三方 HTML/CSS（例如来自 Auth0），一致的作用域将确保你的样式仅应用于它们适用的组件。

使用唯一类名可以帮助确保第三方 CSS 不应用于你自己的 HTML。例如，许多项目使用 `button`、`btn` 或 `icon` 类名，因此即使不使用 BEM 等策略，添加特定于应用和/或组件的前缀（例如 `ButtonClose-icon`）也可以提供一些保护。
:::

<div class="style-example style-example-bad">
<h3>Bad</h3>

```jsx
<button class="btn btn-close">×</button>

<style>
.btn-close {
  background-color: red;
}
</style>
```

</div>

<div class="style-example style-example-good">
<h3>Good</h3>

```tsx
<button class="button button-close">×</button>

<style>
.button {
  border: none;
  border-radius: 2px;
}

.button-close {
  background-color: red;
}
</style>
```

```jsx
<button className={styles.button + ' ' + styles.buttonClose}>×</button>

{/* 使用 CSS modules */}
<style module>
.button {
  border: none;
  border-radius: 2px;
}

.buttonClose {
  background-color: red;
}
</style>
```

```jsx
<button class="c-Button c-Button--close">×</button>

{/* 使用 BEM 约定 */}
<style>
.c-Button {
  border: none;
  border-radius: 2px;
}

.c-Button--close {
  background-color: red;
}
</style>
```

</div>
