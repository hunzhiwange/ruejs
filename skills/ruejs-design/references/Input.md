# Input · 输入框

处理单行文本，示例用 onInput 实时同步。

## 常用参数与事件

- `type` `string`，默认 `'text'`
- `value` `string|number`
- `variant` `'outlined'|'filled'|'ghost'|'borderless'`
- `allowClear` `boolean|InputAllowClearConfig`
- `showCount` `boolean|InputShowCountConfig`
- `onInput` `(event: Event)`
- `onChange` `(event: Event)`
- `onPressEnter` `(event: KeyboardEvent)`

## 接入要点

- value 为字符串或数字。onInput 和 onChange 传 Event，从目标元素读取 value。onPressEnter 响应回车。
- prefix、suffix 在输入框内，addonBefore、addonAfter 在框外。allowClear 启用清空。
- 原生事件的 currentTarget 在异步处理前应先读取。需要数值范围和步长时使用 InputNumber。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { Input } from '@rue-js/design'

export const Demo = () => {
  const text = ref('')
  return (
    <Input
      value={text.value}
      onInput={e => (text.value = (e.currentTarget as HTMLInputElement).value)}
    />
  )
}
```
