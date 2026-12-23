# Timeline · 时间线

展示事件历史，强调顺序与状态。

## 常用参数与事件

- `orientation` `'horizontal'|'vertical'`
- `mode` `TimelinePlacement|'alternate'`
- `reverse` `boolean`
- `pending` 内容
- `compact` `boolean`

## 接入要点

- items 每项给 key、title、content。orientation 调方向，mode 设布局，reverse 反转，pending 补等待节点。
- pending 可表示末尾待处理节点。要倒序时只在数据或 reverse 中选一处反转。

## 示例

```tsx
import { Timeline } from '@rue-js/design'

export const Demo = () => <Timeline items={[{ key: '1', title: '今天', content: '已发货' }]} />
```
