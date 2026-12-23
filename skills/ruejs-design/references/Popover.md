# Popover · 气泡卡片

在触发器旁展示说明或操作区域。

## 常用参数与事件

- `trigger` `'hover'|'click'|'focus'|'contextMenu' 或对应数组`
- `placement` `PopoverPlacement`，默认 `'top'`
- `open` `boolean`
- `arrow` `PopoverArrow`，默认 `true`
- `destroyOnHidden` `boolean`，默认 `false`
- `mouseEnterDelay` `number`，默认 `0.08`
- `onOpenChange` `(open: boolean)`

## 接入要点

- title 放标题，content 放正文。trigger 控制触发方式，placement 定位，受控用 open 和 onOpenChange。
- 内容中有按钮时优先点击触发。需要每次重置内容时启用 destroyOnHidden。

## 示例

```tsx
import { Popover, Button } from '@rue-js/design'

export const Demo = () => (
  <Popover content="含税金额">
    <Button>说明</Button>
  </Popover>
)
```
