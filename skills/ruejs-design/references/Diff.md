# Diff · 对比

在同一画面中拖动比较修改前后的内容。

## 常用参数与事件

- `value` `number`
- `defaultValue` `number`
- `min` `number`
- `max` `number`
- `step` `number`
- `onChange` `(value: number, event: Event)`

## 接入要点

- 用 Item1、Item2 放前后内容，Resizer 提供拖柄。defaultValue 指定初始位置，onChange(value, event) 返回数值。
- 两侧使用相同宽高比，并给容器设置稳定高度，避免拖动时内容跳位。

## 示例

```tsx
import { Diff } from '@rue-js/design'

export const Demo = () => (
  <Diff>
    <Diff.Item1>前</Diff.Item1>
    <Diff.Item2>后</Diff.Item2>
    <Diff.Resizer />
  </Diff>
)
```
