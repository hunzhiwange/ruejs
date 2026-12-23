# Tooltip · 工具提示

在悬停或聚焦时解释图标或短标签。

## 常用参数与事件

- `tip` `string|number`
- `placement` `TooltipPlacement`，默认 `'top'`
- `trigger` `'hover'|'click'|'focus'|'contextMenu' 或对应数组`
- `arrow` `boolean`，默认 `true`
- `disabled` `boolean`
- `onOpenChange` `(open: boolean)`

## 接入要点

- tip 提供短文本，包裹可交互触发器。placement 调位置，trigger 设触发方式。复杂内容可用 Tooltip.Content。
- 不在提示中放需要点击的动作，交互内容改用 Popover。仅图标按钮仍应提供可访问名称。

## 示例

```tsx
import { Tooltip, Button } from '@rue-js/design'

export const Demo = () => (
  <Tooltip tip="复制链接">
    <Button>复制</Button>
  </Tooltip>
)
```
