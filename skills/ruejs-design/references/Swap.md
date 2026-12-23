# Swap · 切换

在两个可视内容间切换，例如显示密码或切换图标。

## 常用参数与事件

- `checked` `boolean`
- `defaultChecked` `boolean`
- `indeterminate` `boolean`
- `rotate` `boolean`
- `flip` `boolean`
- `onCheckedChange` `(checked: boolean, event: Event)`

## 接入要点

- checked 控制开关，onCheckedChange(checked, event) 取布尔值。第三态用 indeterminate 和 Swap.Indeterminate。
- 受控时选 checked 和 onCheckedChange。需要加载态或提交布尔字段时用 Toggle 更直接。

## 示例

```tsx
import { Swap } from '@rue-js/design'

export const Demo = () => (
  <Swap>
    <Swap.On>开</Swap.On>
    <Swap.Off>关</Swap.Off>
  </Swap>
)
```
