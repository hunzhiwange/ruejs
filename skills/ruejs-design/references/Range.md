# Range · 范围选择

调整有明确上下限的数值。

## 常用参数与事件

- `min` `数字、数字字符串或对应响应式引用`
- `max` `数字、数字字符串或对应响应式引用`
- `step` `数字、数字字符串或对应响应式引用`
- `value` `数字、数字字符串或对应响应式引用`
- `onValueChange` `(value: number, event: Event)`
- `onValueCommit` `(value: number, event: Event)`

## 接入要点

- min、max、step 定义范围和步长。onValueChange(value,event) 实时取数值，onValueCommit 在提交时处理。onChange 首参是 Event。
- 拖动时用 onValueChange 同步读数，需要提交接口时用 onValueCommit，避免每次移动都请求。

## 示例

```tsx
import { ref } from '@rue-js/rue'
import { Range } from '@rue-js/design'

export const Demo = () => {
  const percent = ref(0)
  return <Range value={percent.value} min={0} max={100} onValueChange={v => (percent.value = v)} />
}
```
