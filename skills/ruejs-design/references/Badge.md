# Badge · 徽标

给按钮或头像附加数量、状态或角标。

## 常用参数与事件

- `variant` `'neutral'|'primary'|'secondary'|'accent'|'info'|'success'|'warning'|'error'`
- `count` `number|string`
- `overflowCount` `number`
- `showZero` `boolean`
- `dot` `boolean`
- `offset` `[number|string, number|string]`

## 接入要点

- 数量用 count，超限用 overflowCount，零值用 showZero，纯圆点用 dot。包裹目标时用 offset 调位置。
- 数字 0 默认可能隐藏，要展示零值显式开启 showZero。颜色预设用 variant，独立状态点可用 Status。

## 示例

```tsx
import { Badge } from '@rue-js/design'

export const Demo = () => <Badge variant="success">已付</Badge>
```
