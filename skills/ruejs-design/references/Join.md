# Join · 组合项

让相邻按钮或输入区域视觉相连。

## 常用参数与事件

- `direction` `'horizontal'|'vertical'`
- `wrap` `boolean`
- `block` `boolean`
- `itemClassName` `string`

## 接入要点

- direction 取 horizontal 或 vertical。相邻项用 Join.Item 包裹，block 撑满容器，wrap 允许换行。
- 每个独立区域放在 Join.Item 内。希望各项保留间距时用 Space。

## 示例

```tsx
import { Join } from '@rue-js/design'

export const Demo = () => (
  <Join>
    <Join.Item>左</Join.Item>
    <Join.Item>右</Join.Item>
  </Join>
)
```
