# 受控组件 {#controlled-component}

父组件保存状态，通过 JSX 属性把值传给子组件。子组件收到用户输入后调用回调，由父组件决定如何更新状态。

## 文本输入 {#text-input}

原生输入框的 `onInput` 收到 DOM 事件。下面的 `NameField` 从事件中读取文本，让父组件的 `onChange` 直接收到字符串。

```tsx
import { type FC, ref } from '@rue-js/rue'

type NameFieldProps = {
  value: string
  onChange: (value: string) => void
}

const NameField: FC<NameFieldProps> = props => (
  <input
    value={props.value}
    onInput={(event: Event) => props.onChange((event.target as HTMLInputElement).value)}
  />
)

const Profile: FC = () => {
  const name = ref('小明')
  return (
    <section>
      <NameField
        value={name.value}
        onChange={value => {
          name.value = value
        }}
      />
      <p>姓名：{name.value}</p>
      <button
        onClick={() => {
          name.value = ''
        }}
      >
        清空
      </button>
    </section>
  )
}
```

点击清空按钮时，父组件修改状态，输入框和预览会一起更新。复选框可以接收 `checked` 和一个传递布尔值的回调，见[受控组件示例](/examples/controlled-component)。

## 多个字段 {#multiple-fields}

属性名和回调名由组件的 Props 类型定义。下面的编辑器只对标题去掉首尾空格，正文保留原始输入。

```tsx
<ArticleFields
  title={title.value}
  onTitleChange={value => {
    title.value = value.trim()
  }}
  content={content.value}
  onContentChange={value => {
    content.value = value
  }}
/>
```

查看[多字段表单示例](/examples/multiple-fields)或了解[原生表单事件](/guide/guide/essentials/forms)。
