# InputNumber · 数字输入

限制数值范围、步长或精度。

## 常用参数与事件

- `value` `string|number|null`
- `min` `number|string`
- `max` `number|string`
- `step` `number|string`，默认 `1`
- `precision` `number`
- `stringMode` `boolean`，默认 `false`
- `changeOnBlur` `boolean`，默认 `true`
- `formatter` `(value: InputNumberValue|null, info: InputNumberFormatterInfo) => string`
- `parser` `(input: string) => number|string|null|undefined`
- `onChange` `(value: InputNumberValue|null)`

## 接入要点

- min、max、step 限制范围及步长，precision 指定精度。onChange(value) 返回数字、字符串或 null，清空时保留空值。
- stringMode 开启后保留字符串，避免金额过早转成浮点数。formatter 负责展示，parser 把输入还原为数字文本。
- 原生 onInput 的处理方式不适用于这里的 onChange。先判断 null 再做计算，避免清空后误保存为 0。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { InputNumber } from '@rue-js/design'

export const Quantity = () => {
  const qty = ref<string | number | null>(1)
  return (
    <InputNumber min={1} precision={0} value={qty.value} onChange={next => (qty.value = next)} />
  )
}
```
