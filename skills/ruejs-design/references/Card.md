# Card · 卡片

用于聚合一条记录的标题、正文和操作。

## 常用参数与事件

- `title` `string|number`
- `type` `'default'|'inner'`，默认 `'default'`
- `bordered` `boolean`
- `loading` `boolean`
- `hoverable` `boolean`
- `activeTabKey` `string`
- `onTabChange` `(key: string)`

## 接入要点

- title 指定标题，loading 控制加载态，hoverable 开启悬停效果。卡内页签用 tabList、activeTabKey 和 onTabChange。
- 启用 tabList 后将 activeTabKey 与内容源绑定，切换页签时同时更新正文。

## 示例

```tsx
import { Card } from '@rue-js/design'

export const Demo = () => (
  <Card>
    <Card.Body>订单详情</Card.Body>
  </Card>
)
```
