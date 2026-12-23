# 表单输入绑定 {#form-input-bindings}

在 JSX 中用属性显示当前状态，用事件处理器把用户输入写回状态。根据控件选择属性和事件。

- 文本框和 `<textarea>` 使用 `value` 和 `onInput`。
- 复选框和单选框使用 `checked` 和 `onChange`。
- 单选 `<select>` 使用 `value` 和 `onChange`。多选时在处理器中读取 `selectedOptions`。

在响应式状态中设置初始值。可以在[表单输入与转换](/examples/form-inputs)中试试这些写法。

## 基本用法 {#basic-usage}

### 文本 {#text}

```tsx
import { ref } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

const TextInput: FC = () => {
  const message = ref('')

  return (
    <div>
      <p>消息是：{message.value}</p>
      <input
        value={message.value}
        onInput={e => (message.value = (e.target as HTMLInputElement).value)}
        placeholder="编辑我"
      />
    </div>
  )
}
```

使用输入法时，`input` 事件可能在文字组合期间触发。如果只想在确认输入后执行搜索等操作，可在处理器中检查 `InputEvent.isComposing`。

### 多行文本 {#multiline-text}

```tsx
import { ref } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

const TextArea: FC = () => {
  const message = ref('')

  return (
    <div>
      <span>多行消息是：</span>
      <p style={{ whiteSpace: 'pre-line' }}>{message.value}</p>
      <textarea
        value={message.value}
        onInput={e => (message.value = (e.target as HTMLTextAreaElement).value)}
        placeholder="添加多行"
      />
    </div>
  )
}
```

注意在 `<textarea>` 中使用插值是行不通的。使用 `value` 绑定代替。

```tsx
{
  /* 不好 */
}
;<textarea>{text.value}</textarea>

{
  /* 好 */
}
;<textarea value={text.value} onInput={handleInput} />
```

### 复选框 {#checkbox}

单个复选框，布尔值：

```tsx
import { ref } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

const Checkbox: FC = () => {
  const checked = ref(false)

  return (
    <div>
      <input
        type="checkbox"
        id="checkbox"
        checked={checked.value}
        onChange={e => (checked.value = (e.target as HTMLInputElement).checked)}
      />
      <label for="checkbox">{checked.value ? '已选中' : '未选中'}</label>
    </div>
  )
}
```

我们也可以将多个复选框绑定到同一个数组或 [Set](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Set) 值：

```tsx
import { ref } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

const MultiCheckbox: FC = () => {
  const checkedNames = ref<string[]>([])

  const handleChange = (value: string, checked: boolean) => {
    if (checked) {
      checkedNames.value.push(value)
    } else {
      const index = checkedNames.value.indexOf(value)
      if (index > -1) {
        checkedNames.value.splice(index, 1)
      }
    }
  }

  return (
    <div>
      <div>已选中的名字：{checkedNames.value.join(', ')}</div>

      <input
        type="checkbox"
        id="jack"
        value="Jack"
        checked={checkedNames.value.includes('Jack')}
        onChange={e => handleChange('Jack', (e.target as HTMLInputElement).checked)}
      />
      <label for="jack">Jack</label>

      <input
        type="checkbox"
        id="john"
        value="John"
        checked={checkedNames.value.includes('John')}
        onChange={e => handleChange('John', (e.target as HTMLInputElement).checked)}
      />
      <label for="john">John</label>

      <input
        type="checkbox"
        id="mike"
        value="Mike"
        checked={checkedNames.value.includes('Mike')}
        onChange={e => handleChange('Mike', (e.target as HTMLInputElement).checked)}
      />
      <label for="mike">Mike</label>
    </div>
  )
}
```

在这种情况下，`checkedNames` 数组将始终包含当前选中复选框的值。

### 单选框 {#radio}

```tsx
import { ref } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

const Radio: FC = () => {
  const picked = ref('')

  return (
    <div>
      <div>已选择：{picked.value}</div>

      <input
        type="radio"
        id="one"
        value="One"
        checked={picked.value === 'One'}
        onChange={e => (picked.value = (e.target as HTMLInputElement).value)}
      />
      <label for="one">One</label>

      <input
        type="radio"
        id="two"
        value="Two"
        checked={picked.value === 'Two'}
        onChange={e => (picked.value = (e.target as HTMLInputElement).value)}
      />
      <label for="two">Two</label>
    </div>
  )
}
```

### 选择器 {#select}

单选：

```tsx
import { ref } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

const Select: FC = () => {
  const selected = ref('')

  return (
    <div>
      <div>已选择：{selected.value}</div>

      <select
        value={selected.value}
        onChange={e => (selected.value = (e.target as HTMLSelectElement).value)}
      >
        <option disabled value="">
          请选择一个
        </option>
        <option value="A">A</option>
        <option value="B">B</option>
        <option value="C">C</option>
      </select>
    </div>
  )
}
```

:::tip 注意
如果你的 `value` 绑定的初始值不匹配任何选项，`<select>` 元素将以"未选择"状态渲染。在 iOS 上，这会导致用户无法选择第一个项目，因为在这种情况下 iOS 不会触发 change 事件。因此建议提供一个带有空值的禁用选项，如上例所示。
:::

多选（绑定到数组）：

```tsx
import { ref } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

const MultiSelect: FC = () => {
  const selected = ref<string[]>([])

  const handleChange = (options: HTMLOptionsCollection) => {
    const values: string[] = []
    for (let i = 0; i < options.length; i++) {
      if (options[i].selected) {
        values.push(options[i].value)
      }
    }
    selected.value = values
  }

  return (
    <div>
      <div>已选择：{selected.value.join(', ')}</div>

      <select
        multiple
        value={selected.value}
        onChange={e => handleChange((e.target as HTMLSelectElement).options)}
      >
        <option>A</option>
        <option>B</option>
        <option>C</option>
      </select>
    </div>
  )
}
```

可以使用 `map()` 动态渲染选择器选项：

```tsx
import { ref } from '@rue-js/rue'
import type { FC } from '@rue-js/rue'

const DynamicSelect: FC = () => {
  const selected = ref('A')

  const options = ref([
    { text: 'One', value: 'A' },
    { text: 'Two', value: 'B' },
    { text: 'Three', value: 'C' },
  ])

  return (
    <div>
      <div>已选择：{selected.value}</div>

      <select
        value={selected.value}
        onChange={e => (selected.value = (e.target as HTMLSelectElement).value)}
      >
        {options.value.map(option => (
          <option value={option.value}>{option.text}</option>
        ))}
      </select>
    </div>
  )
}
```

## 值绑定 {#value-bindings}

对于单选、复选和选择器选项，`value` 绑定的值通常是静态字符串（对于复选框是布尔值）：

```tsx
{
  /* `picked` 被选中时是字符串 "a" */
}
;<input type="radio" checked={picked.value === 'a'} onChange={() => (picked.value = 'a')} />

{
  /* `toggle` 是 true 或 false */
}
;<input
  type="checkbox"
  checked={toggle.value}
  onChange={e => (toggle.value = (e.target as HTMLInputElement).checked)}
/>

{
  /* `selected` 是第一个选项被选中时的字符串 "abc" */
}
;<select value={selected.value} onChange={handleChange}>
  <option value="abc">ABC</option>
</select>
```

但有时我们可能想将值绑定到当前活动实例的动态属性上。我们可以使用变量来实现这一点。此外，使用变量允许我们将输入值绑定到非字符串值。

### 复选框 {#checkbox-1}

```tsx
<input
  type="checkbox"
  checked={toggle.value === 'yes'}
  onChange={e => {
    toggle.value = (e.target as HTMLInputElement).checked ? 'yes' : 'no'
  }}
/>
```

你也可以绑定到动态值：

```tsx
<input
  type="checkbox"
  checked={toggle.value === dynamicTrueValue.value}
  onChange={e => {
    toggle.value = (e.target as HTMLInputElement).checked
      ? dynamicTrueValue.value
      : dynamicFalseValue.value
  }}
/>
```

:::tip 提示
使用这种方式时，复选框的值绑定不会影响输入的 `value` 属性，因为浏览器不会在表单提交中包含未选中的复选框。要保证在表单中提交两个值之一（例如"是"或"否"），请使用单选输入代替。
:::

### 单选框 {#radio-1}

```tsx
<input
  type="radio"
  checked={pick.value === first.value}
  onChange={() => pick.value = first.value}
/>
<input
  type="radio"
  checked={pick.value === second.value}
  onChange={() => pick.value = second.value}
/>
```

`pick` 将在第一个单选输入被选中时设置为 `first` 的值，在第二个被选中时设置为 `second` 的值。

### 选择器选项 {#select-options}

浏览器提供的选项值是字符串。需要保存对象时，可以用选项的 ID 查找对应的数据。

```tsx
<select
  value={selected.value.id}
  onChange={event => {
    const id = (event.target as HTMLSelectElement).value
    const item = items.find(item => item.id === id)
    if (item) selected.value = item
  }}
>
  {items.map(item => (
    <option key={item.id} value={item.id}>
      {item.label}
    </option>
  ))}
</select>
```

## 提交时机与输入转换 {#input-conversion}

### 失焦后更新 {#lazy}

文本框使用 `onInput` 时每次输入都可以更新状态。改用 `onChange`，用户修改内容并移开焦点时才会提交。

```tsx
<input value={msg.value} onChange={e => (msg.value = (e.target as HTMLInputElement).value)} />
```

### 转换为数字 {#number}

用 `valueAsNumber` 读取数字，单独处理清空输入的情况。

```tsx
const age = ref<number | ''>(18)

<input
  type="number"
  value={age.value}
  onInput={event => {
    const input = event.target as HTMLInputElement
    age.value = input.value === '' ? '' : input.valueAsNumber
  }}
/>
```

### 去掉首尾空格 {#trim}

如果你想自动修剪用户输入的空白字符，你可以在事件处理器中使用 `trim()`：

```tsx
<input value={msg.value} onInput={e => (msg.value = (e.target as HTMLInputElement).value.trim())} />
```

## 与组件一起使用 {#controlled-components}

将值和回调传给子组件，可以复用相同的表单逻辑。详见[受控组件](/guide/guide/components/controlled-component)。
